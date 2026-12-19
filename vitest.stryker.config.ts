import { defineConfig } from 'vitest/config';

// Mutation testing runs only the deterministic domain/unit suites against the
// sandboxed copy of packages/core. Integration suites need Docker and would
// make every mutant slow without adding coverage for pure domain code.
export default defineConfig({
  test: {
    include: ['tests/domain/**/*.spec.ts', 'tests/unit/**/*.spec.ts'],
    exclude: ['tests/ui/**', 'node_modules/**'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: { enabled: false },
  },
});
