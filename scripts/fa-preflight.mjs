#!/usr/bin/env node
/**
 * Real-agent preflight for the packaged worker (issue #43).
 *
 *   node scripts/fa-preflight.mjs
 *
 * Proves that the worker image can execute the supported fa CLI and that
 * FaAdapter.preflight reports actionable operator errors. It only inspects the
 * CLI and the adapter's configuration checks: it makes no model call, reads no
 * auth file and prints no credential value (variable names only).
 *
 * Exit code 0 means every check passed; 1 lists the failed checks.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FaAdapter } from '../apps/worker/src/agent.ts';
import { findExecutable } from '../apps/worker/src/isolation.ts';

const executable = process.env.ORBIT_FA_EXECUTABLE?.trim() || 'fa';
const pathValue = process.env.PATH ?? '';
const home = mkdtempSync(join(tmpdir(), 'orbit-fa-preflight-'));
const childEnv = { PATH: pathValue, HOME: home, TMPDIR: home, CI: '1', NO_COLOR: '1' };
const results = [];

function check(name, run) {
  try {
    const detail = run();
    results.push({ name, passed: true });
    console.log(`ok ${name}${detail === undefined ? '' : ` ${detail}`}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ name, passed: false, message });
    console.error(`FAIL ${name}: ${message}`);
  }
}

/** Runs preflight and returns the error message only when it matches the expected code. */
function expectPreflightError(options, expected) {
  try {
    new FaAdapter(options).preflight();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!expected.test(message)) throw new Error(`unexpected preflight error: ${message}`);
    return message.split(':')[0];
  }
  throw new Error('preflight unexpectedly passed');
}

try {
  console.log(`fa-preflight: executable=${executable}`);

  check('fa.version', () => {
    const version = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 15_000, env: childEnv });
    if (version.error) throw new Error(`could not execute ${executable}: ${version.error.code ?? 'spawn failed'}`);
    if (version.status !== 0) throw new Error(`${executable} --version exited with ${version.status}`);
    const value = version.stdout.trim();
    if (!/^\d+\.\d+\.\d+/.test(value)) throw new Error(`unexpected ${executable} --version output`);
    return value;
  });

  check('fa.path', () => {
    const found = findExecutable(executable, pathValue);
    if (!found) throw new Error(`${executable} is not on PATH`);
    return found;
  });

  check('preflight.configured', () => {
    new FaAdapter({ executable, model: 'preflight/model', allowAmbientAuth: true, env: { PATH: pathValue } }).preflight();
    return 'model + ambient auth';
  });

  check('preflight.missing-executable', () =>
    expectPreflightError(
      { executable: 'orbit-missing-fa', model: 'preflight/model', allowAmbientAuth: true, env: { PATH: pathValue } },
      /FA_EXECUTABLE_NOT_FOUND:.*ORBIT_FA_EXECUTABLE/,
    ),
  );

  check('preflight.missing-model', () =>
    expectPreflightError({ executable, allowAmbientAuth: true, env: { PATH: pathValue } }, /FA_MODEL_MISSING:.*fa --list-models/),
  );

  check('preflight.unconfigured-credentials', () =>
    expectPreflightError({ executable, model: 'preflight/model', env: { PATH: pathValue } }, /FA_CREDENTIALS_UNCONFIGURED:.*ORBIT_FA_CREDENTIAL_ENV/),
  );

  check('preflight.missing-credential', () =>
    expectPreflightError(
      { executable, model: 'preflight/model', credentialEnv: ['ORBIT_PREFLIGHT_MISSING_CREDENTIAL'], env: { PATH: pathValue } },
      /FA_CREDENTIAL_MISSING: ORBIT_PREFLIGHT_MISSING_CREDENTIAL/,
    ),
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.passed);
console.log(`passed ${results.length - failed.length}/${results.length} checks`);
if (failed.length > 0) {
  console.error(`fa preflight failed: ${failed.map((result) => result.name).join(', ')}`);
  process.exitCode = 1;
}
