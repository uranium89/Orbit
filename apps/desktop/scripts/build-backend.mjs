/**
 * Builds the self-contained backend bundles that ship inside the desktop app.
 *
 * The API, worker and migration entrypoints are bundled with esbuild so the
 * packaged app needs no backend node_modules. PostgreSQL itself comes from
 * embedded-postgres, which stays in the Electron main process. The SQL
 * migrations are copied next to the bundles because OrbitStore resolves them
 * relative to its own module URL (`../migrations/`).
 */
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));
const outdir = `${desktopRoot}/dist/backend`;

await rm(`${desktopRoot}/dist/backend`, { recursive: true, force: true });
await rm(`${desktopRoot}/dist/migrations`, { recursive: true, force: true });

for (const [entry, name] of [
  ['apps/api/src/server.ts', 'api'],
  ['apps/worker/src/server.ts', 'worker'],
  ['packages/database/src/migrate.ts', 'migrate'],
]) {
  await build({
    entryPoints: [`${repositoryRoot}/${entry}`],
    outfile: `${outdir}/${name}.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: false,
    // pg only loads pg-native when the caller asks for a native client; it is
    // optional and must not be resolved at package time.
    external: ['pg-native'],
    // Some CommonJS dependencies call require() for Node built-ins. ESM output
    // needs a real require function for those calls.
    banner: { js: "import { createRequire as __orbitCreateRequire } from 'node:module'; const require = __orbitCreateRequire(import.meta.url);" },
    logLevel: 'warning',
  });
}

await cp(`${repositoryRoot}/packages/database/migrations`, `${desktopRoot}/dist/migrations`, { recursive: true });
// The worker executes the deterministic fake agent as a child script, so it
// must exist next to the bundled worker entry (the real fa CLI is not bundled).
await cp(`${repositoryRoot}/apps/worker/src/fake-agent.mjs`, `${desktopRoot}/dist/backend/fake-agent.mjs`);
console.log('Built desktop backend bundles in apps/desktop/dist/backend.');
