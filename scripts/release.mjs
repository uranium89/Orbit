#!/usr/bin/env node
/**
 * Release CLI: prepare a release commit, assemble the release manifest and
 * verify a downloaded release bundle.
 *
 *   node scripts/release.mjs prepare  [--version <semver>] [--bump rc|patch|minor|major]
 *                                     [--date YYYY-MM-DD] [--since <ref>] [--dry-run] [--force]
 *   node scripts/release.mjs manifest [--staging <dir>] [--desktop <dir>] [--date YYYY-MM-DD]
 *   node scripts/release.mjs verify   [--staging <dir>] [--allow-ancestor]
 *
 * `prepare` is the only command that writes tracked files (version bump,
 * CHANGELOG.md, docs/releases/<version>.md). `manifest` and `verify` work on the
 * gitignored release staging directory.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  compareSemver,
  createReleaseManifest,
  formatChecksums,
  formatSemver,
  parseChecksums,
  parseConventionalCommit,
  parseReleaseTag,
  parseSemver,
  renderChangelogEntry,
  renderReleaseNotes,
  resolveReleaseVersion,
  serializeManifest,
  verifyChecksums,
} from '../packages/core/src/release.ts';

const root = resolve(import.meta.dirname, '..');
const CHANGELOG_HEADER =
  '# Changelog\n\nAll notable changes to Orbit are documented here. Entries are generated from conventional commits by `npm run release:prepare`; the release notes are generated from the manifest by `npm run release:manifest`.\n';

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function gitOrNull(...args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function commandOrNull(command, args) {
  try {
    return execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function sha256File(path) {
  const hash = createHash('sha256');
  await new Promise((done, fail) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', fail);
    stream.on('end', done);
  });
  return hash.digest('hex');
}

function releaseTags() {
  return git('tag', '--list', 'v*').split('\n').filter(Boolean);
}

/** The highest release tag that is an ancestor of HEAD (the changelog boundary). */
function previousTag() {
  const tags = releaseTags()
    .map((tag) => ({ tag, version: parseReleaseTag(tag) }))
    .filter((entry) => entry.version !== null)
    .sort((left, right) => compareSemver(left.version, right.version));
  for (let index = tags.length - 1; index >= 0; index -= 1) {
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', tags[index].tag, 'HEAD'], { cwd: root, stdio: 'ignore' });
      return tags[index].tag;
    } catch {
      // Not an ancestor: keep looking for an older release tag.
    }
  }
  return null;
}

function commitsSince(tag) {
  const range = tag === null ? 'HEAD' : `${tag}..HEAD`;
  const raw = execFileSync('git', ['log', '--no-merges', '--format=%H%x1f%s%x1f%b%x1e', range], { cwd: root, encoding: 'utf8' });
  return raw
    .split('\x1e')
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, subject, body = ''] = record.split('\x1f');
      return parseConventionalCommit({ sha, subject: subject ?? '', body });
    });
}

function workspacePackageFiles() {
  const rootPackage = readJson(join(root, 'package.json'));
  const files = ['package.json'];
  for (const pattern of rootPackage.workspaces ?? []) {
    const base = pattern.replace(/\/\*$/, '');
    if (pattern.endsWith('/*')) {
      for (const name of readdirSync(join(root, base)).sort()) {
        if (existsSync(join(root, base, name, 'package.json'))) files.push(join(base, name, 'package.json'));
      }
    } else if (existsSync(join(root, pattern, 'package.json'))) {
      files.push(join(pattern, 'package.json'));
    }
  }
  return files;
}

/** Bumps every workspace version and the internal @orbit dependency ranges, then refreshes the lockfile. */
function applyVersion(version) {
  for (const file of workspacePackageFiles()) {
    const path = join(root, file);
    const packageJson = readJson(path);
    packageJson.version = version;
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      const dependencies = packageJson[field];
      if (dependencies === undefined) continue;
      for (const name of Object.keys(dependencies)) {
        if (name.startsWith('@orbit/')) dependencies[name] = version;
      }
    }
    writeFileSync(path, `${JSON.stringify(packageJson, null, 2)}\n`);
  }
  execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts'], { cwd: root, stdio: 'inherit' });
}

function removeChangelogEntry(text, version) {
  const marker = `## ${version} - `;
  const start = text.indexOf(marker);
  if (start === -1) return text;
  const next = text.indexOf('\n## ', start + marker.length);
  return `${text.slice(0, start)}${next === -1 ? '' : text.slice(next + 1)}`.trimEnd();
}

async function prepare(args) {
  const { values } = parseArgs({
    args,
    options: {
      version: { type: 'string' },
      bump: { type: 'string', default: 'rc' },
      date: { type: 'string' },
      since: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  const bump = values.bump;
  if (!['rc', 'patch', 'minor', 'major'].includes(bump)) throw new Error(`Unknown bump: ${bump} (expected rc, patch, minor or major)`);
  const base = readJson(join(root, 'package.json')).version;
  const version = values.version ?? resolveReleaseVersion({ base, tags: releaseTags(), bump });
  parseSemver(version);
  const date = values.date ?? new Date().toISOString().slice(0, 10);
  // --since is for the window before the first release tag exists; afterwards
  // the highest ancestor release tag is the reproducible boundary.
  const previous = values.since ?? previousTag();
  if (previous !== null) git('rev-parse', '--verify', `${previous}^{commit}`);
  const commits = commitsSince(previous);
  const entry = renderChangelogEntry({ version, date, commits });

  console.log(`Base version: ${base}`);
  console.log(`Previous release tag: ${previous ?? '(none, full history)'}`);
  console.log(`Release version: ${version}`);
  console.log(`Commits in changelog: ${commits.length}`);
  console.log(`\n${entry}`);
  if (values['dry-run']) {
    console.log('Dry run: no files were written.');
    return;
  }

  const changelogPath = join(root, 'CHANGELOG.md');
  let changelog = existsSync(changelogPath) ? await readFile(changelogPath, 'utf8') : CHANGELOG_HEADER;
  if (changelog.includes(`## ${version} - `)) {
    if (!values.force) throw new Error(`CHANGELOG.md already has an entry for ${version}; pass --force to replace it.`);
    changelog = removeChangelogEntry(changelog, version);
  }
  const firstEntry = changelog.indexOf('\n## ');
  const preamble = firstEntry === -1 ? changelog.trimEnd() : changelog.slice(0, firstEntry).trimEnd();
  const rest = firstEntry === -1 ? '' : changelog.slice(firstEntry + 1);
  const nextChangelog = `${preamble}\n\n${entry}${rest.length > 0 ? `\n${rest.replace(/^\n+/, '')}` : ''}`;
  writeFileSync(changelogPath, nextChangelog.endsWith('\n') ? nextChangelog : `${nextChangelog}\n`);

  const notesPath = join(root, 'docs', 'releases', `v${version}.md`);
  await mkdir(resolve(notesPath, '..'), { recursive: true });
  await writeFile(
    notesPath,
    `# Orbit ${version} release notes\n\n${entry}\n## Verify, install and roll back\n\nSee \`docs/release-runbook.md\` for the supported host, credentials, smoke/acceptance checks and the artifact-based installation. Rollback restores the previous image archive and, when a migration ran, the pre-upgrade backup (\`docs/operations-runbook.md\`).\n\nThe release gate uses the deterministic fake agent; it is not a live-model claim. Live \`fa\` acceptance is a separate, credentialed activity (\`RR-7\`).\n`,
  );

  applyVersion(version);
  await mkdir(join(root, 'reports'), { recursive: true });
  writeJson(join(root, 'reports', 'release-prepare.json'), {
    version,
    date,
    previousTag: previous,
    changelogCommits: commits.length,
    changelogEntrySha256: createHash('sha256').update(entry).digest('hex'),
  });
  console.log(`Wrote CHANGELOG.md and docs/releases/v${version}.md; bumped every workspace to ${version}.`);
  console.log(`Next: review, then commit "chore(release): v${version}" and tag v${version} after the required checks pass.`);
}

async function copyArtifact(sourceDir, staging, name, kind) {
  const source = join(sourceDir, name);
  if (!existsSync(source)) throw new Error(`Missing release artifact: ${source}`);
  await copyFile(source, join(staging, name));
  return { name, kind };
}

async function manifest(args) {
  const { values } = parseArgs({
    args,
    options: {
      staging: { type: 'string', default: 'release' },
      desktop: { type: 'string', default: 'apps/desktop/release' },
      images: { type: 'string', default: 'reports/release-images.json' },
      date: { type: 'string' },
    },
  });
  const version = readJson(join(root, 'package.json')).version;
  parseSemver(version);
  const date = values.date ?? new Date().toISOString().slice(0, 10);
  const staging = resolve(root, values.staging);
  await mkdir(staging, { recursive: true });

  const sha = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const dirty = git('status', '--porcelain').length > 0;
  const exactTag = gitOrNull('describe', '--exact-match', '--tags', 'HEAD');
  const exactVersion = exactTag === null ? null : parseReleaseTag(exactTag);
  const tag = exactVersion !== null && formatSemver(exactVersion) === version ? exactTag : null;

  for (const file of ['compose.yaml', 'compose.release.yaml', '.env.example']) {
    await copyArtifact(root, staging, file, 'compose');
  }
  const sourceArchive = `orbit-source-${version}.tar.gz`;
  execFileSync('git', ['archive', `--format=tar.gz`, `--prefix=orbit-${version}/`, '-o', join(staging, sourceArchive), 'HEAD'], { cwd: root });
  const imageArchive = `orbit-images-${version}.tar`;
  if (!existsSync(join(staging, imageArchive))) throw new Error(`Missing ${imageArchive}; run: npm run release:images`);

  const desktop = [];
  if (existsSync(resolve(root, values.desktop))) {
    for (const name of readdirSync(resolve(root, values.desktop)).sort()) {
      if ((!name.endsWith('.AppImage') && !name.endsWith('.deb')) || !name.includes(`-${version}-`)) continue;
      await copyArtifact(resolve(root, values.desktop), staging, name, 'desktop');
      desktop.push({ name, kind: 'desktop', sha256: await sha256File(join(staging, name)), bytes: (await stat(join(staging, name))).size });
    }
  }

  const imagesPath = resolve(root, values.images);
  if (!existsSync(imagesPath)) throw new Error(`Missing ${values.images}; run: npm run release:images`);
  const images = readJson(imagesPath);

  // An explicit list, not a directory scan: a stale file from another build can
  // never end up checksummed into this candidate.
  const artifactInputs = [
    { name: 'compose.yaml', kind: 'compose' },
    { name: 'compose.release.yaml', kind: 'compose' },
    { name: '.env.example', kind: 'compose' },
    { name: sourceArchive, kind: 'source' },
    { name: imageArchive, kind: 'image-archive' },
  ];
  const artifacts = [];
  for (const input of artifactInputs) {
    artifacts.push({ ...input, sha256: await sha256File(join(staging, input.name)), bytes: (await stat(join(staging, input.name))).size });
  }

  const releaseManifest = createReleaseManifest({
    schemaVersion: 1,
    version,
    date,
    git: { sha, tree, tag, dirty },
    toolchain: {
      node: process.version,
      npm: commandOrNull('npm', ['--version']) ?? 'unknown',
      docker: commandOrNull('docker', ['version', '--format', '{{.Server.Version}}']),
      compose: commandOrNull('docker', ['compose', 'version', '--short']),
    },
    images,
    desktop,
    artifacts,
  });
  await writeFile(join(staging, 'MANIFEST.json'), serializeManifest(releaseManifest));
  await writeFile(join(staging, 'SHA256SUMS'), formatChecksums([...artifacts, ...desktop]));
  const notes = renderReleaseNotes({
    version,
    date,
    gitSha: sha,
    commits: commitsSince(previousTag()),
    artifacts,
    images,
    desktop,
  });
  await writeFile(join(staging, 'release-notes.md'), notes);
  console.log(
    `Wrote ${join(staging, 'MANIFEST.json')}, SHA256SUMS (${artifacts.length} artifacts) and release-notes.md for ${version} at ${sha.slice(0, 12)}.`,
  );
}

async function verify(args) {
  const { values } = parseArgs({
    args,
    options: {
      staging: { type: 'string', default: 'release' },
      'allow-ancestor': { type: 'boolean', default: false },
    },
  });
  const staging = resolve(root, values.staging);
  const problems = [];
  const manifest = readJson(join(staging, 'MANIFEST.json'));
  const expected = parseChecksums(await readFile(join(staging, 'SHA256SUMS'), 'utf8'));
  const actual = [];
  for (const artifact of [...manifest.artifacts, ...manifest.desktop]) {
    const path = join(staging, artifact.name);
    if (!existsSync(path)) {
      problems.push(`missing artifact: ${artifact.name}`);
      continue;
    }
    const info = await stat(path);
    const sha256 = await sha256File(path);
    actual.push({ name: artifact.name, sha256 });
    if (sha256 !== artifact.sha256) problems.push(`manifest hash mismatch: ${artifact.name}`);
    if (info.size !== artifact.bytes) problems.push(`manifest size mismatch: ${artifact.name}`);
  }
  const diff = verifyChecksums(expected, actual);
  for (const name of diff.missing) problems.push(`SHA256SUMS lists a missing file: ${name}`);
  for (const name of diff.mismatched) problems.push(`SHA256SUMS mismatch: ${name}`);
  for (const name of diff.extra) problems.push(`SHA256SUMS has no entry for: ${name}`);

  const head = git('rev-parse', 'HEAD');
  const provenanceOk =
    head === manifest.git.sha ||
    (values['allow-ancestor'] === true &&
      (() => {
        try {
          execFileSync('git', ['merge-base', '--is-ancestor', manifest.git.sha, 'HEAD'], { cwd: root, stdio: 'ignore' });
          return true;
        } catch {
          return false;
        }
      })());
  if (!provenanceOk)
    problems.push(`manifest source commit ${manifest.git.sha} is not HEAD (${head})${values['allow-ancestor'] ? ' or an ancestor of it' : ''}`);
  if (git('rev-parse', `${manifest.git.sha}^{tree}`) !== manifest.git.tree) problems.push('manifest git tree does not match the recorded commit');

  const imageArchive = manifest.artifacts.find((artifact) => artifact.kind === 'image-archive');
  if (imageArchive === undefined) {
    problems.push('no image archive in the manifest');
  } else {
    const dockerManifest = JSON.parse(
      execFileSync('tar', ['-xOf', join(staging, imageArchive.name), 'manifest.json'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }),
    );
    const tags = dockerManifest.flatMap((entry) => entry.RepoTags ?? []);
    for (const image of manifest.images) if (!tags.includes(image.tag)) problems.push(`image archive is missing ${image.tag}`);
  }

  await mkdir(join(root, 'reports'), { recursive: true });
  writeJson(join(root, 'reports', 'release-verify.json'), { passed: problems.length === 0, version: manifest.version, gitSha: manifest.git.sha, problems });
  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS ${manifest.version}: ${actual.length} artifacts match SHA256SUMS and MANIFEST.json; provenance ${manifest.git.sha.slice(0, 12)}.`);
}

const [command, ...args] = process.argv.slice(2);
if (command === 'prepare') await prepare(args);
else if (command === 'manifest') await manifest(args);
else if (command === 'verify') await verify(args);
else {
  console.error('Usage: node scripts/release.mjs <prepare|manifest|verify> [options]');
  process.exitCode = command === undefined ? 1 : 2;
}
