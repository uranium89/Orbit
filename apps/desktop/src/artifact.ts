import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

/**
 * Inspection helpers for the packaged desktop artifact.
 *
 * They are pure (path lists in, findings out) so the release script can run
 * them on a real `release/` directory while the policy stays unit tested: the
 * package must contain the Electron bundles and backend resources, and must
 * not contain settings, secrets, user data or sources.
 */

export interface PackagedInspectionInput {
  /** Files in the packaged app directory (resources/app), relative and slash separated. */
  appEntries: string[];
  /** Files under resources/ that Orbit ships (backend, migrations, web). */
  resourceFiles: string[];
}

export interface PackagedInspection {
  problems: string[];
  summary: { appFiles: number; resourceFiles: number };
}

const REQUIRED_APP_ENTRIES = ['dist/main.mjs', 'dist/preload.cjs', 'package.json'];
const REQUIRED_RESOURCE_FILES = ['backend/api.mjs', 'backend/worker.mjs', 'backend/migrate.mjs', 'backend/fake-agent.mjs', 'web/index.html'];
const ALLOWED_APP_ROOTS = new Set(['dist', 'node_modules', 'package.json']);

function forbiddenReason(path: string): string | undefined {
  const segments = path.split('/');
  const name = segments[segments.length - 1] ?? '';
  const lower = path.toLowerCase();
  if (name === 'settings.json' || name === 'runtime.json') return 'user settings or runtime state';
  if (name === '.env' || name.startsWith('.env.')) return 'environment file';
  if (name === 'id_rsa' || /\.(pem|key|p12|pfx)$/i.test(name)) return 'private key material';
  if (lower.includes('data/postgres') || lower.endsWith('data/postgres')) return 'embedded database files';
  if (segments.includes('.git')) return 'git metadata';
  if (lower.startsWith('apps/') || lower.startsWith('packages/') || lower.startsWith('tests/')) return 'monorepo sources';
  return undefined;
}

/** Checks a packaged app's contents. An empty `problems` array means it passed. */
export function inspectPackagedApp(input: PackagedInspectionInput): PackagedInspection {
  const problems: string[] = [];
  const app = new Set(input.appEntries);
  const resources = new Set(input.resourceFiles);

  for (const entry of REQUIRED_APP_ENTRIES) if (!app.has(entry)) problems.push(`Missing required app entry: ${entry}`);
  for (const entry of REQUIRED_RESOURCE_FILES) if (!resources.has(entry)) problems.push(`Missing required resource: ${entry}`);
  if (![...resources].some((file) => file.startsWith('migrations/') && file.endsWith('.sql')))
    problems.push('Missing SQL migrations under resources/migrations.');
  if (![...resources].some((file) => file.startsWith('web/assets/'))) problems.push('Missing built web assets under resources/web/assets.');

  for (const entry of app) {
    const reason = forbiddenReason(entry);
    if (reason) problems.push(`Forbidden packaged file (${reason}): ${entry}`);
    const root = entry.split('/')[0] ?? '';
    if (!ALLOWED_APP_ROOTS.has(root)) problems.push(`Unexpected app entry outside the allowlist: ${entry}`);
  }
  for (const entry of resources) {
    const reason = forbiddenReason(entry);
    if (reason) problems.push(`Forbidden packaged file (${reason}): ${entry}`);
  }

  return { problems, summary: { appFiles: app.size, resourceFiles: resources.size } };
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve());
  });
  return hash.digest('hex');
}

export interface ChecksumEntry {
  file: string;
  sha256: string;
}

/** Formats a `sha256sum -c` compatible SHA256SUMS file. */
export function formatChecksums(entries: ChecksumEntry[]): string {
  return entries.map((entry) => `${entry.sha256}  ${entry.file}\n`).join('');
}
