import { z } from 'zod';

import { AGENT_ENV_ALLOWLIST } from './isolation.ts';

const workerConfigSchema = z
  .object({
    databaseUrl: z
      .string()
      .url()
      .refine((value) => new URL(value).protocol === 'postgresql:', 'Must use the postgresql:// protocol'),
    agentMode: z.enum(['fake', 'fa']).default('fake'),
    agentOutputMode: z.enum(['json', 'rpc']).default('json'),
    faExecutable: z.string().trim().min(1).max(1_024).default('fa'),
    faProvider: z.string().trim().min(1).max(200).nullable().default(null),
    faModel: z.string().trim().min(1).max(300).nullable().default(null),
    faCredentialEnv: z
      .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, 'Must be an uppercase environment variable name'))
      .max(16)
      .default([]),
    faAllowAmbientAuth: z.boolean().default(false),
    pollIntervalMs: z.number().int().min(50).max(60_000).default(250),
    runTimeoutMs: z.number().int().min(1_000).max(600_000).default(120_000),
    leaseSeconds: z.number().int().min(5).max(3_600).default(120),
    healthHost: z.string().min(1).default('0.0.0.0'),
    healthPort: z.number().int().min(1).max(65_535).default(3001),
    agentMaxRecords: z.number().int().min(1).max(100_000).default(10_000),
    agentMaxRecordBytes: z
      .number()
      .int()
      .min(1_024)
      .max(10 * 1024 * 1024)
      .default(1024 * 1024),
    agentMaxLineBytes: z
      .number()
      .int()
      .min(1_024)
      .max(10 * 1024 * 1024)
      .default(1024 * 1024),
    agentMaxFileBytes: z
      .number()
      .int()
      .min(1_024)
      .max(2 * 1024 * 1024 * 1024)
      .default(256 * 1024 * 1024),
    agentMaxOpenFiles: z.number().int().min(16).max(65_536).default(2_048),
    agentMinFreeBytes: z
      .number()
      .int()
      .min(0)
      .max(10 * 1024 * 1024 * 1024 * 1024)
      .default(256 * 1024 * 1024),
  })
  .strict();

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

const environmentNames: Record<keyof WorkerConfig, string> = {
  databaseUrl: 'DATABASE_URL',
  agentMode: 'ORBIT_AGENT_MODE',
  agentOutputMode: 'ORBIT_FA_OUTPUT_MODE',
  faExecutable: 'ORBIT_FA_EXECUTABLE',
  faProvider: 'ORBIT_FA_PROVIDER',
  faModel: 'ORBIT_FA_MODEL',
  faCredentialEnv: 'ORBIT_FA_CREDENTIAL_ENV',
  faAllowAmbientAuth: 'ORBIT_FA_ALLOW_AMBIENT_AUTH',
  pollIntervalMs: 'ORBIT_POLL_INTERVAL_MS',
  runTimeoutMs: 'ORBIT_RUN_TIMEOUT_MS',
  leaseSeconds: 'ORBIT_LEASE_SECONDS',
  healthHost: 'ORBIT_WORKER_BIND_HOST',
  healthPort: 'ORBIT_WORKER_HEALTH_PORT',
  agentMaxRecords: 'ORBIT_AGENT_MAX_RECORDS',
  agentMaxRecordBytes: 'ORBIT_AGENT_MAX_RECORD_BYTES',
  agentMaxLineBytes: 'ORBIT_AGENT_MAX_LINE_BYTES',
  agentMaxFileBytes: 'ORBIT_AGENT_MAX_FILE_BYTES',
  agentMaxOpenFiles: 'ORBIT_AGENT_MAX_OPEN_FILES',
  agentMinFreeBytes: 'ORBIT_AGENT_MIN_FREE_BYTES',
};

/** Credential names that would turn the fa allowlist into a database, Docker or worker-secret channel. */
const forbiddenCredentialNames = new Set(['DATABASE_URL', 'HOME', 'PATH', 'TMPDIR', 'TMP', 'TEMP', 'SSH_AUTH_SOCK', 'LD_PRELOAD', 'NODE_OPTIONS']);
const forbiddenCredentialPrefix = /^(?:ORBIT_|POSTGRES|PG|DOCKER|XDG_|GIT_|NPM_CONFIG|ELECTRON_|PI_CODING_AGENT|FA_CODING_AGENT)/;

export function credentialNameAllowed(name: string): boolean {
  return !forbiddenCredentialNames.has(name) && !forbiddenCredentialPrefix.test(name) && !(AGENT_ENV_ALLOWLIST as readonly string[]).includes(name);
}

function numberFromEnv(value: string | undefined, fallback: number): number {
  return value === undefined || value.trim() === '' ? fallback : Number(value);
}

function booleanFromEnv(value: string | undefined, fallback: boolean): boolean | string {
  if (value === undefined || value.trim() === '') return fallback;
  if (/^(?:1|true|yes)$/i.test(value.trim())) return true;
  if (/^(?:0|false|no)$/i.test(value.trim())) return false;
  return value;
}

function listFromEnv(value: string | undefined): string[] {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    ),
  ];
}

function nullableFromEnv(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const result = workerConfigSchema.safeParse({
    databaseUrl: env.DATABASE_URL,
    agentMode: env.ORBIT_AGENT_MODE ?? 'fake',
    agentOutputMode: env.ORBIT_FA_OUTPUT_MODE ?? env.FA_OUTPUT_MODE ?? 'json',
    faExecutable: env.ORBIT_FA_EXECUTABLE ?? 'fa',
    faProvider: nullableFromEnv(env.ORBIT_FA_PROVIDER),
    faModel: nullableFromEnv(env.ORBIT_FA_MODEL),
    faCredentialEnv: listFromEnv(env.ORBIT_FA_CREDENTIAL_ENV),
    faAllowAmbientAuth: booleanFromEnv(env.ORBIT_FA_ALLOW_AMBIENT_AUTH, false),
    pollIntervalMs: numberFromEnv(env.ORBIT_POLL_INTERVAL_MS, 250),
    runTimeoutMs: numberFromEnv(env.ORBIT_RUN_TIMEOUT_MS, 120_000),
    leaseSeconds: numberFromEnv(env.ORBIT_LEASE_SECONDS, 120),
    healthHost: env.ORBIT_WORKER_BIND_HOST ?? '0.0.0.0',
    healthPort: numberFromEnv(env.ORBIT_WORKER_HEALTH_PORT, 3001),
    agentMaxRecords: numberFromEnv(env.ORBIT_AGENT_MAX_RECORDS, 10_000),
    agentMaxRecordBytes: numberFromEnv(env.ORBIT_AGENT_MAX_RECORD_BYTES, 1024 * 1024),
    agentMaxLineBytes: numberFromEnv(env.ORBIT_AGENT_MAX_LINE_BYTES, 1024 * 1024),
    agentMaxFileBytes: numberFromEnv(env.ORBIT_AGENT_MAX_FILE_BYTES, 256 * 1024 * 1024),
    agentMaxOpenFiles: numberFromEnv(env.ORBIT_AGENT_MAX_OPEN_FILES, 2_048),
    agentMinFreeBytes: numberFromEnv(env.ORBIT_AGENT_MIN_FREE_BYTES, 256 * 1024 * 1024),
  });
  if (!result.success) {
    const details = result.error.issues.map((issue) => {
      const key = issue.path[0] as keyof WorkerConfig | undefined;
      return `- ${key ? environmentNames[key] : 'Configuration'}: ${issue.message}`;
    });
    throw new Error(`Invalid worker configuration:\n${details.join('\n')}`);
  }

  const config = result.data;
  const details: string[] = [];
  for (const name of config.faCredentialEnv) {
    if (!credentialNameAllowed(name)) {
      details.push(`- ORBIT_FA_CREDENTIAL_ENV: ${name} is reserved and cannot be forwarded to the agent.`);
    }
  }
  if (config.agentMode === 'fa') {
    if (!config.faModel) details.push('- ORBIT_FA_MODEL: Required when ORBIT_AGENT_MODE=fa. Choose a model with `fa --list-models`.');
    if (config.faCredentialEnv.length === 0 && !config.faAllowAmbientAuth) {
      details.push(
        '- ORBIT_FA_CREDENTIAL_ENV: Name at least one provider credential variable (for example FPT_API_KEY), or set ORBIT_FA_ALLOW_AMBIENT_AUTH=1 for a provider that needs no credentials.',
      );
    }
    for (const name of config.faCredentialEnv) {
      if (!env[name]?.trim()) details.push(`- ${name}: Not set in the worker environment; set it from a secret manager or gitignored .env.`);
    }
  }
  if (details.length > 0) throw new Error(`Invalid worker configuration:\n${details.join('\n')}`);
  return config;
}
