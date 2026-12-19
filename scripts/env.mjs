import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Reads a gitignored .env file into a plain object. Values are never logged:
 * scripts only use them to talk to the local stack.
 */
export function readDotEnv(path = resolve(process.cwd(), '.env')) {
  let source;
  try {
    source = readFileSync(path, 'utf8');
  } catch {
    return {};
  }
  const values = {};
  for (const line of source.split('\n')) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

/** Environment first, then .env, then the fallback. */
export function orbitEnv(name, fallback) {
  if (process.env[name] !== undefined && process.env[name] !== '') return process.env[name];
  const dotenv = readDotEnv();
  if (dotenv[name] !== undefined && dotenv[name] !== '') return dotenv[name];
  return fallback;
}

export function orbitBaseUrl() {
  const port = orbitEnv('ORBIT_HTTP_PORT', '8080');
  return orbitEnv('ORBIT_BASE_URL', `http://127.0.0.1:${port}`).replace(/\/$/, '');
}

export function adminCredentials() {
  const email = orbitEnv('ORBIT_ADMIN_EMAIL');
  const password = orbitEnv('ORBIT_ADMIN_PASSWORD');
  if (!email || !password) {
    throw new Error('Set ORBIT_ADMIN_EMAIL and ORBIT_ADMIN_PASSWORD in the environment or the gitignored .env file.');
  }
  return { email, password };
}
