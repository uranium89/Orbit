import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Playwright owns tests/ui; keeping it out of Vitest prevents a bare
    // `vitest run` from executing browser specs in the Node environment.
    include: ['tests/**/*.spec.ts'],
    exclude: ['tests/ui/**', 'node_modules/**'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcovonly'],
      reportsDirectory: 'coverage',
      // All server-side production code is measured, including files no test
      // imports yet. The web UI is covered by the Playwright UI/a11y suites
      // instead: its behaviour lives in a real browser, not in Vitest.
      include: ['apps/api/src/**/*.ts', 'apps/worker/src/**/*.ts', 'apps/desktop/src/**/*.ts', 'packages/*/src/**/*.ts'],
      exclude: [
        'apps/web/**',
        'tests/**',
        // Thin process entrypoints and barrel re-exports carry no domain logic.
        '**/server.ts',
        '**/index.ts',
        'packages/database/src/migrate.ts',
        'packages/database/src/operations-cli.ts',
        'packages/database/src/observability-cli.ts',
        // Electron entrypoints and process wiring need a display and a real
        // embedded PostgreSQL; scripts/desktop-smoke.mjs exercises them end to end.
        'apps/desktop/src/main.ts',
        'apps/desktop/src/preload.ts',
        'apps/desktop/src/backend.ts',
        'apps/desktop/src/postgres.ts',
        'apps/desktop/src/child-process.ts',
        'apps/desktop/src/ipc.ts',
      ],
      thresholds: {
        statements: 80,
        lines: 80,
        // The merge policy is the fail-closed core: it keeps a stricter floor.
        'packages/core/src/run-policy.ts': { statements: 90, lines: 90, functions: 90 },
        'packages/core/src/run-state.ts': { statements: 90, lines: 90, functions: 90 },
      },
    },
  },
});
