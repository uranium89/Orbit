/**
 * Inspects a packaged Orbit desktop release and records checksums.
 *
 * It reads the real `apps/desktop/release` output (or ORBIT_DESKTOP_RELEASE_DIR):
 * the app directory and extra resources of the unpacked app, the AppImage after
 * extracting it, and the deb file list. It fails when the package contains
 * secrets, user data or sources, or misses a required bundle, and always writes
 * SHA256SUMS next to the distributable artifacts plus a JSON report.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { formatChecksums, inspectPackagedApp, sha256File } from '../apps/desktop/src/artifact.ts';

const execFileAsync = promisify(execFile);
const releaseDir = resolve(process.env.ORBIT_DESKTOP_RELEASE_DIR ?? 'apps/desktop/release');
const reportPath = resolve(process.env.ORBIT_DESKTOP_ARTIFACT_REPORT ?? 'reports/desktop-artifact.json');

async function walk(root, prefix = '') {
  let entries;
  try {
    entries = await readdir(join(root, prefix), { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await walk(root, path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function findFiles(root, predicate) {
  return (await walk(root)).filter(predicate).map((file) => join(root, file));
}

async function inspectResources(resourcesDir) {
  const appEntries = await walk(join(resourcesDir, 'app'));
  const resourceFiles = [];
  for (const directory of ['backend', 'migrations', 'web']) {
    for (const file of await walk(join(resourcesDir, directory))) resourceFiles.push(`${directory}/${file}`);
  }
  const inspection = inspectPackagedApp({ appEntries, resourceFiles });
  return { inspection, appEntries: appEntries.length, resourceFiles: resourceFiles.length };
}

function report(problems, lines) {
  for (const line of lines) console.log(line);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    process.exitCode = 1;
  } else {
    console.log('PASS packaged desktop artifact contains the expected bundles and no secrets, user data or sources');
  }
}

const releaseInfo = await stat(releaseDir).catch(() => undefined);
if (!releaseInfo?.isDirectory()) {
  console.error(`No desktop release directory at ${releaseDir}. Run: npm run package -w @orbit/desktop`);
  process.exit(1);
}

const appPackage = (await findFiles(releaseDir, (file) => file.endsWith('resources/app/package.json')))[0];
const unpacked = appPackage ? await inspectResources(dirname(dirname(appPackage))) : undefined;
const artifacts = await findFiles(releaseDir, (file) => file.endsWith('.AppImage') || file.endsWith('.deb'));
const appImage = artifacts.find((file) => file.endsWith('.AppImage'));
const deb = artifacts.find((file) => file.endsWith('.deb'));

const problems = [...(unpacked?.inspection.problems ?? [])];
const lines = [];
if (unpacked) {
  lines.push(`Inspected unpacked app: ${unpacked.appEntries} app files, ${unpacked.resourceFiles} resource files.`);
} else {
  problems.push('No unpacked app with resources/app/package.json was found.');
}

let appImageInspection;
if (appImage) {
  const temporary = await mkdtemp(join(tmpdir(), 'orbit-appimage-'));
  try {
    await execFileAsync(appImage, ['--appimage-extract'], { cwd: temporary, timeout: 120_000 });
    appImageInspection = await inspectResources(join(temporary, 'squashfs-root', 'resources'));
    problems.push(...appImageInspection.inspection.problems.map((problem) => `AppImage: ${problem}`));
    lines.push(`Extracted AppImage and inspected ${appImageInspection.appEntries} app files.`);
  } catch (error) {
    problems.push(`Could not extract the AppImage: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
} else {
  problems.push('No AppImage artifact was found.');
}

let debFiles = 0;
if (deb) {
  try {
    const { stdout } = await execFileAsync('dpkg-deb', ['--contents', deb], { maxBuffer: 32 * 1024 * 1024 });
    const listing = stdout.split('\n').filter(Boolean);
    debFiles = listing.length;
    for (const required of ['resources/app/dist/main.mjs', 'resources/backend/api.mjs', 'resources/backend/worker.mjs', 'resources/web/index.html']) {
      if (!listing.some((line) => line.includes(required))) problems.push(`deb is missing ${required}`);
    }
    lines.push(`Inspected deb: ${debFiles} entries.`);
  } catch (error) {
    problems.push(`Could not inspect the deb: ${error instanceof Error ? error.message : String(error)}`);
  }
} else {
  problems.push('No deb artifact was found.');
}

const checksums = [];
for (const artifact of artifacts.sort()) {
  checksums.push({ file: basename(artifact), sha256: await sha256File(artifact) });
}
if (checksums.length > 0) {
  await writeFile(join(releaseDir, 'SHA256SUMS'), formatChecksums(checksums));
  lines.push(`Wrote ${join(releaseDir, 'SHA256SUMS')} for ${checksums.length} artifact(s).`);
}

await mkdir(dirname(reportPath), { recursive: true });
await writeFile(
  reportPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      releaseDir,
      commit: process.env.GITHUB_SHA ?? undefined,
      unpacked: unpacked ? { ...unpacked.inspection.summary, problems: unpacked.inspection.problems } : undefined,
      appImage: appImageInspection ? { ...appImageInspection.inspection.summary, problems: appImageInspection.inspection.problems } : undefined,
      deb: deb ? { files: debFiles, name: basename(deb) } : undefined,
      artifacts: checksums,
      passed: problems.length === 0,
    },
    null,
    2,
  )}\n`,
);
report(problems, lines);
