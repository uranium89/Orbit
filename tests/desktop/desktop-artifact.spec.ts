import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { formatChecksums, inspectPackagedApp, sha256File } from '../../apps/desktop/src/artifact';

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const packagedEntries = {
  appEntries: ['dist/main.mjs', 'dist/preload.cjs', 'node_modules/embedded-postgres/index.js', 'package.json'],
  resourceFiles: [
    'backend/api.mjs',
    'backend/worker.mjs',
    'backend/migrate.mjs',
    'backend/fake-agent.mjs',
    'migrations/0001_initial.sql',
    'web/index.html',
    'web/assets/index-abc123.js',
  ],
};

describe('packaged app inspection', () => {
  it('accepts a complete package with the expected resources', () => {
    expect(inspectPackagedApp(packagedEntries)).toEqual({ problems: [], summary: { appFiles: 4, resourceFiles: 7 } });
  });

  it('reports missing Electron bundles and backend resources', () => {
    const inspection = inspectPackagedApp({ appEntries: ['package.json'], resourceFiles: ['web/index.html'] });
    expect(inspection.problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/dist\/main\.mjs/),
        expect.stringMatching(/dist\/preload\.cjs/),
        expect.stringMatching(/backend\/api\.mjs/),
        expect.stringMatching(/backend\/worker\.mjs/),
        expect.stringMatching(/backend\/migrate\.mjs/),
        expect.stringMatching(/migrations/),
        expect.stringMatching(/web\/assets/),
      ]),
    );
  });

  it('rejects secrets, user data and source files inside the package', () => {
    const inspection = inspectPackagedApp({
      ...packagedEntries,
      appEntries: [...packagedEntries.appEntries, 'settings.json', 'node_modules/example/.env', 'node_modules/example/server.key', 'apps/api/src/server.ts'],
      resourceFiles: [...packagedEntries.resourceFiles, 'backend/data/postgres/PG_VERSION'],
    });
    expect(inspection.problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/settings\.json/),
        expect.stringMatching(/\.env/),
        expect.stringMatching(/server\.key/),
        expect.stringMatching(/apps\/api\/src\/server\.ts/),
        expect.stringMatching(/data\/postgres/),
      ]),
    );
  });

  it('rejects app entries outside the expected layout', () => {
    const inspection = inspectPackagedApp({ appEntries: [...packagedEntries.appEntries, 'builder-debug.yml'], resourceFiles: packagedEntries.resourceFiles });
    expect(inspection.problems).toEqual(expect.arrayContaining([expect.stringMatching(/outside the allowlist: builder-debug\.yml/)]));
  });
});

describe('release checksums', () => {
  it('hashes a file with SHA-256 and formats a SHA256SUMS file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orbit-checksum-'));
    temporaryDirectories.push(directory);
    const file = join(directory, 'Orbit-0.1.0.AppImage');
    await writeFile(file, 'artifact');
    const expected = createHash('sha256').update('artifact').digest('hex');
    expect(await sha256File(file)).toBe(expected);
    expect(formatChecksums([{ file: 'Orbit-0.1.0.AppImage', sha256: expected }])).toBe(`${expected}  Orbit-0.1.0.AppImage\n`);
  });
});
