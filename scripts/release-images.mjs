#!/usr/bin/env node
/**
 * Builds the immutable container images of the release candidate, records their
 * ids and exports them as a loadable archive.
 *
 *   npm run release:images
 *
 * Release images are tagged `orbit-<service>:<version>`; the PostgreSQL base
 * image is pinned by its explicit version tag. The archive is written to
 * `release/orbit-images-<version>.tar`. The release manifest pins every tag and
 * image id, and `compose.release.yaml` uses `pull_policy: never`, so a host can
 * only run the exact images from the archive.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const staging = resolve(root, process.env.ORBIT_RELEASE_STAGING ?? 'release');
mkdirSync(staging, { recursive: true });

const definitions = [
  { service: 'app', dockerfile: 'Dockerfile', target: 'app' },
  { service: 'worker', dockerfile: 'Dockerfile', target: 'worker' },
  { service: 'ops', dockerfile: 'Dockerfile.ops' },
  { service: 'web', dockerfile: 'apps/web/Dockerfile' },
];

function imageId(tag) {
  return execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', tag], { cwd: root, encoding: 'utf8' }).trim();
}

const images = [];
for (const definition of definitions) {
  const tag = `orbit-${definition.service}:${version}`;
  console.log(`Building ${tag} from ${definition.dockerfile}${definition.target ? ` (target ${definition.target})` : ''}`);
  execFileSync('docker', ['build', '-t', tag, '-f', definition.dockerfile, ...(definition.target ? ['--target', definition.target] : []), '.'], {
    cwd: root,
    stdio: 'inherit',
  });
  images.push({ service: definition.service, tag, id: imageId(tag), source: 'release' });
}

// The worker image must carry a working, pinned fa CLI and pass the same
// preflight matrix the packaged deployment runs. No model call, no credentials.
const faPreflight = execFileSync('docker', ['run', '--rm', `orbit-worker:${version}`, 'node', 'scripts/fa-preflight.mjs'], {
  cwd: root,
  encoding: 'utf8',
});
console.log(faPreflight.trim());
if (!/passed (\d+)\/\1 checks/.test(faPreflight)) throw new Error('The worker image fa preflight did not pass every check.');

// The database is an upstream image: pin the explicit version tag, ship it in
// the archive and record its id so a host never pulls a different one.
const postgresTag = 'postgres:18.1-alpine';
try {
  imageId(postgresTag);
} catch {
  console.log(`Pulling ${postgresTag} (not present locally)`);
  execFileSync('docker', ['pull', postgresTag], { cwd: root, stdio: 'inherit' });
}
images.push({ service: 'postgres', tag: postgresTag, id: imageId(postgresTag), source: 'base' });

// The overlay must cover every service with the recorded image and forbid pulls.
const config = JSON.parse(
  execFileSync('docker', ['compose', '--profile', 'ops', '-f', 'compose.yaml', '-f', 'compose.release.yaml', 'config', '--format', 'json'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      ORBIT_RELEASE_VERSION: version,
      POSTGRES_PASSWORD: 'config-validation-only',
      ORBIT_ADMIN_PASSWORD: 'config-validation-only',
      ORBIT_SESSION_SECRET: 'config-validation-only',
    },
  }),
);
const expected = {
  postgres: postgresTag,
  migrate: `orbit-app:${version}`,
  api: `orbit-app:${version}`,
  worker: `orbit-worker:${version}`,
  ops: `orbit-ops:${version}`,
  web: `orbit-web:${version}`,
};
for (const [service, tag] of Object.entries(expected)) {
  const configured = config.services?.[service];
  if (configured === undefined) throw new Error(`compose.release.yaml does not define ${service}`);
  if (configured.image !== tag) throw new Error(`compose.release.yaml ${service} image is ${configured.image}, expected ${tag}`);
  if (configured.pull_policy !== 'never') throw new Error(`compose.release.yaml ${service} must set pull_policy: never`);
}
console.log(`Validated compose.release.yaml: ${Object.keys(expected).length} services pinned with pull_policy never.`);

const archive = join(staging, `orbit-images-${version}.tar`);
console.log(`Exporting ${images.map((image) => image.tag).join(', ')} to ${archive}`);
execFileSync('docker', ['save', '-o', archive, ...images.map((image) => image.tag)], { cwd: root, stdio: 'inherit' });

mkdirSync(join(root, 'reports'), { recursive: true });
writeFileSync(join(root, 'reports', 'release-images.json'), `${JSON.stringify(images, null, 2)}\n`);
for (const image of images) console.log(`ok ${image.service} ${image.tag} ${image.id}`);
console.log(`Wrote ${archive} and reports/release-images.json.`);
