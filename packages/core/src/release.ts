/**
 * Release domain: semantic versions, conventional-commit changelogs, release
 * manifests and checksums.
 *
 * Everything here is pure and deterministic: the same git history, version and
 * artifact hashes always produce byte-identical notes, manifests and checksum
 * files. The CLI adapters in `scripts/` only collect real values (git, docker,
 * filesystem) and write the rendered output.
 */

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SHA1_PATTERN = /^[0-9a-f]{40}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const IMAGE_ID_PATTERN = /^sha256:[0-9a-f]{64}$/;
const ARTIFACT_NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

export interface Semver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: string | null;
}

export function parseSemver(value: string): Semver {
  const match = SEMVER_PATTERN.exec(value.trim());
  if (!match) throw new Error(`Invalid semantic version: ${value}`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

export function formatSemver(version: Semver): string {
  const core = `${version.major}.${version.minor}.${version.patch}`;
  return version.prerelease === null ? core : `${core}-${version.prerelease}`;
}

export function isPrerelease(version: Semver): boolean {
  return version.prerelease !== null;
}

function comparePrerelease(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  const leftParts = left.split('.');
  const rightParts = right.split('.');
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const a = leftParts[index];
    const b = rightParts[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) return Number(a) < Number(b) ? -1 : 1;
    if (aNumeric) return -1;
    if (bNumeric) return 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

export function compareSemver(left: Semver, right: Semver): number {
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

/** A release tag is `v` followed by a semantic version; anything else is ignored. */
export function parseReleaseTag(tag: string): Semver | null {
  if (!tag.startsWith('v')) return null;
  try {
    return parseSemver(tag.slice(1));
  } catch {
    return null;
  }
}

export type ReleaseBump = 'rc' | 'patch' | 'minor' | 'major';

/**
 * Resolves the next release version from the package base version and the
 * existing release tags. `rc` increments the candidate counter of the highest
 * version; `patch`/`minor`/`major` bump its core and produce a stable version.
 */
export function resolveReleaseVersion(input: { base: string; tags: readonly string[]; bump: ReleaseBump }): string {
  const base = parseSemver(input.base);
  const releases = input.tags
    .map(parseReleaseTag)
    .filter((version): version is Semver => version !== null)
    .sort(compareSemver);
  const latest = releases.at(-1) ?? base;
  if (input.bump === 'rc') {
    if (!isPrerelease(latest)) {
      return formatSemver({ ...latest, prerelease: 'rc.1' });
    }
    const identifiers = (latest.prerelease as string).split('.');
    const last = identifiers.at(-1) ?? '';
    if (/^\d+$/.test(last)) {
      identifiers[identifiers.length - 1] = String(Number(last) + 1);
    } else {
      identifiers.push('1');
    }
    return formatSemver({ ...latest, prerelease: identifiers.join('.') });
  }
  const core = { major: latest.major, minor: latest.minor, patch: latest.patch, prerelease: null };
  if (input.bump === 'major') return formatSemver({ major: core.major + 1, minor: 0, patch: 0, prerelease: null });
  if (input.bump === 'minor') return formatSemver({ major: core.major, minor: core.minor + 1, patch: 0, prerelease: null });
  return formatSemver({ major: core.major, minor: core.minor, patch: core.patch + 1, prerelease: null });
}

export interface ConventionalCommit {
  readonly sha: string;
  readonly type: string;
  readonly scope: string | null;
  readonly description: string;
  readonly breaking: boolean;
  readonly breakingNote: string | null;
}

const CONVENTIONAL_PATTERN = /^([A-Za-z]+)(?:\(([^()]+)\))?(!)?: (.+)$/;
const BREAKING_FOOTER_PATTERN = /^BREAKING[ -]CHANGE:\s*(.+)$/m;

export function parseConventionalCommit(input: { sha: string; subject: string; body?: string }): ConventionalCommit {
  if (!SHA1_PATTERN.test(input.sha)) throw new Error(`Invalid commit sha: ${input.sha} (expected 40 lowercase hex characters)`);
  const subject = input.subject.trim();
  const match = CONVENTIONAL_PATTERN.exec(subject);
  const footer = input.body === undefined ? null : (BREAKING_FOOTER_PATTERN.exec(input.body)?.[1]?.trim() ?? null);
  if (!match) {
    return {
      sha: input.sha,
      type: 'other',
      scope: null,
      description: subject,
      breaking: footer !== null,
      breakingNote: footer,
    };
  }
  return {
    sha: input.sha,
    type: match[1]!.toLowerCase(),
    scope: match[2]?.trim() ?? null,
    description: match[4]!.trim(),
    breaking: match[3] === '!' || footer !== null,
    breakingNote: footer,
  };
}

export const CHANGELOG_SECTIONS = [
  { key: 'feat', title: 'Features' },
  { key: 'fix', title: 'Bug fixes' },
  { key: 'perf', title: 'Performance' },
  { key: 'refactor', title: 'Refactors' },
  { key: 'docs', title: 'Documentation' },
  { key: 'build', title: 'Build' },
  { key: 'ci', title: 'CI' },
  { key: 'test', title: 'Tests' },
  { key: 'chore', title: 'Chores' },
  { key: 'revert', title: 'Reverts' },
] as const;

export interface CommitGroups {
  readonly breaking: readonly ConventionalCommit[];
  readonly sections: readonly { readonly key: string; readonly title: string; readonly commits: readonly ConventionalCommit[] }[];
  readonly other: readonly ConventionalCommit[];
}

function bySha(left: ConventionalCommit, right: ConventionalCommit): number {
  return left.sha < right.sha ? -1 : left.sha > right.sha ? 1 : 0;
}

export function groupCommits(commits: readonly ConventionalCommit[]): CommitGroups {
  const known = new Set<string>(CHANGELOG_SECTIONS.map((section) => section.key));
  const sorted = [...commits].sort(bySha);
  const sections = CHANGELOG_SECTIONS.map((section) => ({
    key: section.key,
    title: section.title,
    commits: sorted.filter((commit) => commit.type === section.key),
  })).filter((section) => section.commits.length > 0);
  return {
    breaking: sorted.filter((commit) => commit.breaking),
    sections,
    other: sorted.filter((commit) => !known.has(commit.type)),
  };
}

function assertDate(date: string): void {
  if (!DATE_PATTERN.test(date)) throw new Error(`Invalid release date: ${date} (expected YYYY-MM-DD)`);
}

function commitLine(commit: ConventionalCommit): string {
  const scope = commit.scope === null ? '' : `**${commit.scope}:** `;
  return `- ${scope}${commit.description} (${commit.sha.slice(0, 7)})`;
}

export function renderChangelogEntry(input: { version: string; date: string; commits: readonly ConventionalCommit[] }): string {
  parseSemver(input.version);
  assertDate(input.date);
  const groups = groupCommits(input.commits);
  const lines = [`## ${input.version} - ${input.date}`, ''];
  if (groups.breaking.length > 0) {
    lines.push('### ⚠ BREAKING CHANGES', '', ...groups.breaking.map(commitLine), '');
  }
  for (const section of groups.sections) {
    lines.push(`### ${section.title}`, '', ...section.commits.map(commitLine), '');
  }
  if (groups.other.length > 0) {
    lines.push('### Other', '', ...groups.other.map(commitLine), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

export type ReleaseArtifactKind = 'source' | 'image-archive' | 'desktop' | 'compose' | 'notes' | 'checksums';

export interface ReleaseArtifact {
  readonly name: string;
  readonly kind: ReleaseArtifactKind;
  readonly sha256: string;
  readonly bytes: number;
}

export interface ReleaseImage {
  readonly service: string;
  readonly tag: string;
  readonly id: string;
  /** `release` images are built from this commit and tagged with the version; `base` images are pinned upstream images shipped in the archive. */
  readonly source: 'release' | 'base';
}

export interface ReleaseManifest {
  readonly schemaVersion: 1;
  readonly version: string;
  readonly date: string;
  readonly git: { readonly sha: string; readonly tree: string; readonly tag: string | null; readonly dirty: boolean };
  readonly toolchain: {
    readonly node: string;
    readonly npm: string;
    readonly docker: string | null;
    readonly compose: string | null;
  };
  readonly images: readonly ReleaseImage[];
  readonly desktop: readonly ReleaseArtifact[];
  readonly artifacts: readonly ReleaseArtifact[];
}

function validateArtifact(artifact: ReleaseArtifact, problems: string[]): void {
  if (!ARTIFACT_NAME_PATTERN.test(artifact.name)) problems.push(`Invalid artifact name: ${artifact.name}`);
  if (!SHA256_PATTERN.test(artifact.sha256)) problems.push(`Invalid sha256 for artifact ${artifact.name}: ${artifact.sha256}`);
  if (!Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0) problems.push(`Invalid size for artifact ${artifact.name}: ${artifact.bytes}`);
}

export function createReleaseManifest(input: ReleaseManifest): ReleaseManifest {
  const problems: string[] = [];
  parseSemver(input.version);
  assertDate(input.date);
  if (input.schemaVersion !== 1) problems.push(`Unsupported manifest schemaVersion: ${input.schemaVersion}`);
  if (!SHA1_PATTERN.test(input.git.sha)) problems.push(`Invalid git sha: ${input.git.sha} (expected 40 lowercase hex characters)`);
  if (!SHA1_PATTERN.test(input.git.tree)) problems.push(`Invalid git tree: ${input.git.tree} (expected 40 lowercase hex characters)`);
  if (input.git.dirty) problems.push('Release manifest requires a clean working tree (git.dirty=true)');
  if (input.git.tag !== null) {
    const tag = parseReleaseTag(input.git.tag);
    if (tag === null || formatSemver(tag) !== input.version) problems.push(`Release tag ${input.git.tag} does not match version ${input.version}`);
  }
  if (input.toolchain.node.length === 0 || input.toolchain.npm.length === 0) problems.push('Toolchain node/npm versions are required');

  const services = new Set<string>();
  for (const image of input.images) {
    if (!/^[a-z][a-z0-9-]*$/.test(image.service)) problems.push(`Invalid image service: ${image.service}`);
    if (services.has(image.service)) problems.push(`Duplicate image service: ${image.service}`);
    services.add(image.service);
    if (image.source === 'release') {
      if (!image.tag.endsWith(`:${input.version}`)) problems.push(`Image tag ${image.tag} does not match release version ${input.version}`);
    } else if (!/^[a-z0-9][a-z0-9./-]*:[A-Za-z0-9][A-Za-z0-9._-]*$/.test(image.tag) || image.tag.endsWith(':latest')) {
      problems.push(`Base image ${image.tag} must be pinned to an explicit version tag (not latest)`);
    }
    if (!IMAGE_ID_PATTERN.test(image.id)) problems.push(`Invalid image id for ${image.service}: ${image.id}`);
  }

  const names = new Set<string>();
  for (const artifact of [...input.artifacts, ...input.desktop]) {
    validateArtifact(artifact, problems);
    if (names.has(artifact.name)) problems.push(`Duplicate artifact name: ${artifact.name}`);
    names.add(artifact.name);
  }

  if (problems.length > 0) throw new Error(`Invalid release manifest:\n- ${problems.join('\n- ')}`);
  return {
    ...input,
    images: [...input.images].sort((left, right) => (left.service < right.service ? -1 : left.service > right.service ? 1 : 0)),
    desktop: [...input.desktop].sort((left, right) => (left.name < right.name ? -1 : 1)),
    artifacts: [...input.artifacts].sort((left, right) => (left.name < right.name ? -1 : 1)),
  };
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return Object.fromEntries(entries.map(([key, entry]) => [key, sortKeys(entry)]));
}

export function serializeManifest(manifest: ReleaseManifest): string {
  return `${JSON.stringify(sortKeys(manifest), null, 2)}\n`;
}

export function formatChecksums(artifacts: readonly { readonly name: string; readonly sha256: string }[]): string {
  const sorted = [...artifacts].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return sorted.map((artifact) => `${artifact.sha256}  ${artifact.name}\n`).join('');
}

export function parseChecksums(text: string): { name: string; sha256: string }[] {
  const entries: { name: string; sha256: string }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const match = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line);
    if (!match) throw new Error(`Invalid checksum line: ${line}`);
    entries.push({ sha256: match[1]!, name: match[2]! });
  }
  return entries;
}

export interface ChecksumDiff {
  readonly ok: boolean;
  readonly missing: readonly string[];
  readonly mismatched: readonly string[];
  readonly extra: readonly string[];
}

export function verifyChecksums(
  expected: readonly { readonly name: string; readonly sha256: string }[],
  actual: readonly { readonly name: string; readonly sha256: string }[],
): ChecksumDiff {
  const expectedByName = new Map(expected.map((entry) => [entry.name, entry.sha256]));
  const actualByName = new Map(actual.map((entry) => [entry.name, entry.sha256]));
  const missing: string[] = [];
  const mismatched: string[] = [];
  const extra: string[] = [];
  for (const [name, sha] of expectedByName) {
    const found = actualByName.get(name);
    if (found === undefined) missing.push(name);
    else if (found !== sha) mismatched.push(name);
  }
  for (const name of actualByName.keys()) if (!expectedByName.has(name)) extra.push(name);
  const sort = (values: string[]): string[] => values.sort();
  const diff = { ok: false, missing: sort(missing), mismatched: sort(mismatched), extra: sort(extra) };
  return { ...diff, ok: diff.missing.length === 0 && diff.mismatched.length === 0 && diff.extra.length === 0 };
}

export interface ReleaseNotesInput {
  readonly version: string;
  readonly date: string;
  readonly gitSha: string;
  readonly commits: readonly ConventionalCommit[];
  readonly artifacts: readonly ReleaseArtifact[];
  readonly images: readonly ReleaseImage[];
  readonly desktop: readonly ReleaseArtifact[];
  readonly residualRisks?: readonly string[];
}

export function renderReleaseNotes(input: ReleaseNotesInput): string {
  parseSemver(input.version);
  assertDate(input.date);
  if (!SHA1_PATTERN.test(input.gitSha)) throw new Error(`Invalid git sha: ${input.gitSha} (expected 40 lowercase hex characters)`);
  const images = [...input.images].sort((left, right) => (left.service < right.service ? -1 : left.service > right.service ? 1 : 0));
  const artifacts = [...input.artifacts].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const desktop = [...input.desktop].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const changelog = renderChangelogEntry({ version: input.version, date: input.date, commits: input.commits });
  const lines = [
    `# Orbit ${input.version}`,
    '',
    `Date: ${input.date}`,
    `Source commit: \`${input.gitSha}\``,
    `Release tag: \`v${input.version}\``,
    '',
    changelog.replace(/^## .*\n\n/, '').trimEnd(),
    '',
    '## Container images',
    '',
    ...(images.length === 0
      ? ['No container images are attached to this manifest.']
      : images.map((image) => `- ${image.service}: \`${image.tag}\` (id \`${image.id}\`)`)),
    '',
    '## Artifacts',
    '',
    ...(artifacts.length === 0
      ? ['No artifacts are attached to this manifest.']
      : artifacts.map((artifact) => `- \`${artifact.name}\` (${artifact.kind}, ${artifact.bytes} bytes) sha256 \`${artifact.sha256}\``)),
    ...(desktop.length === 0
      ? []
      : [
          '',
          'Desktop installers (see `docs/desktop-release.md`):',
          '',
          ...desktop.map((artifact) => `- \`${artifact.name}\` (${artifact.bytes} bytes) sha256 \`${artifact.sha256}\``),
        ]),
    '',
    '## Verify',
    '',
    '```sh',
    'sha256sum -c SHA256SUMS',
    '```',
    '',
    'The manifest records the source commit and tree, the container image ids and every artifact hash. A mismatch means the download is corrupt or was modified: do not install it.',
    '',
    '## Install (Compose, from these artifacts)',
    '',
    '```sh',
    'docker load -i orbit-images-<version>.tar',
    'export ORBIT_RELEASE_VERSION=<version>',
    'docker compose -f compose.yaml -f compose.release.yaml up --no-build -d',
    '```',
    '',
    '`compose.release.yaml` pins `pull_policy: never` and `--no-build` forbids a source build, so the host runs exactly the images in the archive. The full procedure, including credentials and smoke checks, is `docs/release-runbook.md`.',
    '',
    '## Rollback',
    '',
    'Keep the previous image archive, `MANIFEST.json` and the pre-upgrade database backup. To roll back:',
    '',
    '```sh',
    'docker compose -f compose.yaml -f compose.release.yaml down   # keeps volumes',
    'docker load -i orbit-images-<previous-version>.tar',
    'export ORBIT_RELEASE_VERSION=<previous-version>',
    'docker compose -f compose.yaml -f compose.release.yaml up --no-build -d',
    '```',
    '',
    'If the release applied a migration, restore the pre-upgrade backup first (`db:rollback`); see `docs/operations-runbook.md`.',
    '',
    '## Known limits',
    '',
    '- The release gate uses the deterministic fake agent. This is not a live-model claim: live `fa` acceptance is a separate, credentialed activity (`RR-7`) and is recorded outside these notes.',
    '- Artifacts are protected by SHA-256 checksums and the recorded provenance, not by a cryptographic signature: no signing credential is configured in this repository.',
    ...(input.residualRisks ?? []).map((risk) => `- ${risk}`),
    '',
  ];
  return lines.join('\n');
}
