import { classifyAgentFailure } from './agent-failure.ts';
import { redact, redactText } from './redaction.ts';

/**
 * Operational signals shared by the API, worker, operator CLI and support
 * bundle. Everything here is pure so it can be tested without a database and so
 * the same thresholds drive alerts and documentation.
 */

export type OperationalLevel = 'debug' | 'info' | 'warn' | 'error';

export interface RunSignal {
  id: string;
  status: string;
  attempt: number;
  maxAttempts: number;
  createdAt: string | Date;
  updatedAt: string | Date;
  leaseOwner?: string | null;
  leaseUntil?: string | Date | null;
  error?: string | null;
}

export interface QueueSummary {
  total: number;
  counts: Record<string, number>;
  queued: number;
  running: number;
  testing: number;
  awaitingApproval: number;
  failed: number;
  merged: number;
  oldestQueuedSeconds: number | null;
  expiredLeases: number;
  retrying: number;
  attemptsExhausted: number;
  activeWorkers: string[];
  recentFailureCount: number;
  failuresByCategory: Record<string, number>;
}

export interface ObservabilityThresholds {
  /** A queued run older than this is a stuck queue, not normal backlog. */
  stuckQueueSeconds: number;
  /** Failures inside this window feed the repeated-failure alert. */
  repeatedFailureWindowSeconds: number;
  /** Consecutive failed runs in the window that indicate a systemic failure. */
  repeatedFailureCount: number;
  /** Lowest acceptable free space before writes risk data loss. */
  lowDiskBytes: number;
  /** Readiness latency above this is degraded, even if the query succeeds. */
  databaseLatencyMs: number;
}

export const DEFAULT_OBSERVABILITY_THRESHOLDS: ObservabilityThresholds = {
  stuckQueueSeconds: 900,
  repeatedFailureWindowSeconds: 3_600,
  repeatedFailureCount: 3,
  lowDiskBytes: 512 * 1024 * 1024,
  databaseLatencyMs: 1_000,
};

export type AlertCode = 'QUEUE_STUCK' | 'RUN_LEASE_EXPIRED' | 'REPEATED_RUN_FAILURES' | 'DATABASE_UNAVAILABLE' | 'DATABASE_SLOW' | 'LOW_DISK' | 'WORKER_SILENT';

export interface OperationalAlert {
  code: AlertCode;
  severity: 'warning' | 'critical';
  message: string;
  observed?: string;
  threshold?: string;
}

function milliseconds(value: string | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function secondsSince(nowMs: number, thenMs: number): number {
  return Math.max(0, Math.round((nowMs - thenMs) / 1000));
}

/** Folds raw run rows into the queue/worker/failure signals an operator needs. */
export function summarizeRuns(runs: readonly RunSignal[], options: { now?: Date; failureWindowSeconds?: number } = {}): QueueSummary {
  const nowMs = (options.now ?? new Date()).getTime();
  const failureWindowMs = (options.failureWindowSeconds ?? DEFAULT_OBSERVABILITY_THRESHOLDS.repeatedFailureWindowSeconds) * 1000;
  const counts: Record<string, number> = {};
  const failuresByCategory: Record<string, number> = {};
  const activeWorkers = new Set<string>();
  let oldestQueuedAt: number | null = null;
  let expiredLeases = 0;
  let retrying = 0;
  let attemptsExhausted = 0;
  let recentFailureCount = 0;

  for (const run of runs) {
    counts[run.status] = (counts[run.status] ?? 0) + 1;
    if (run.status === 'QUEUED') {
      const createdAt = milliseconds(run.createdAt);
      if (createdAt !== null && (oldestQueuedAt === null || createdAt < oldestQueuedAt)) oldestQueuedAt = createdAt;
      if (run.attempt > 1 || run.error) retrying += 1;
    }
    if (run.status === 'RUNNING' || run.status === 'TESTING') {
      const leaseUntil = milliseconds(run.leaseUntil);
      if (leaseUntil !== null && leaseUntil < nowMs) expiredLeases += 1;
      else if (run.leaseOwner) activeWorkers.add(run.leaseOwner);
    }
    if (run.status === 'FAILED' && run.attempt >= run.maxAttempts) attemptsExhausted += 1;
    // A retrying run keeps its last error until it is claimed again, so this
    // catches repeated provider failures before they exhaust every attempt.
    const updatedAt = milliseconds(run.updatedAt ?? run.createdAt);
    if (run.error && updatedAt !== null && nowMs - updatedAt <= failureWindowMs) {
      recentFailureCount += 1;
      const category = classifyAgentFailure(run.error).category;
      failuresByCategory[category] = (failuresByCategory[category] ?? 0) + 1;
    }
  }

  return {
    total: runs.length,
    counts,
    queued: counts.QUEUED ?? 0,
    running: counts.RUNNING ?? 0,
    testing: counts.TESTING ?? 0,
    awaitingApproval: counts.AWAITING_APPROVAL ?? 0,
    failed: counts.FAILED ?? 0,
    merged: counts.MERGED ?? 0,
    oldestQueuedSeconds: oldestQueuedAt === null ? null : secondsSince(nowMs, oldestQueuedAt),
    expiredLeases,
    retrying,
    attemptsExhausted,
    activeWorkers: [...activeWorkers].sort(),
    recentFailureCount,
    failuresByCategory,
  };
}

export function evaluateAlerts(
  input: {
    now?: Date;
    database?: { ok: boolean; latencyMs?: number; error?: string };
    disk?: { path?: string; freeBytes: number | null };
    queue?: QueueSummary;
  },
  thresholds: ObservabilityThresholds = DEFAULT_OBSERVABILITY_THRESHOLDS,
): OperationalAlert[] {
  const alerts: OperationalAlert[] = [];
  if (input.database) {
    if (!input.database.ok) {
      alerts.push({
        code: 'DATABASE_UNAVAILABLE',
        severity: 'critical',
        message: 'PostgreSQL is not reachable; runs cannot be claimed and health checks will fail.',
        ...(input.database.error ? { observed: redactText(input.database.error) } : {}),
      });
    } else if (input.database.latencyMs !== undefined && input.database.latencyMs > thresholds.databaseLatencyMs) {
      alerts.push({
        code: 'DATABASE_SLOW',
        severity: 'warning',
        message: 'PostgreSQL readiness is slower than the documented threshold.',
        observed: `${input.database.latencyMs} ms`,
        threshold: `${thresholds.databaseLatencyMs} ms`,
      });
    }
  }
  if (input.disk && (input.disk.freeBytes === null || input.disk.freeBytes < thresholds.lowDiskBytes)) {
    alerts.push({
      code: 'LOW_DISK',
      severity: 'critical',
      message: `Free disk space is below the reserve${input.disk.path ? ` on ${input.disk.path}` : ''}; further writes can fail or corrupt work.`,
      observed: input.disk.freeBytes === null ? 'unknown' : `${input.disk.freeBytes} bytes`,
      threshold: `${thresholds.lowDiskBytes} bytes`,
    });
  }
  if (input.queue) {
    const queue = input.queue;
    if (queue.oldestQueuedSeconds !== null && queue.oldestQueuedSeconds >= thresholds.stuckQueueSeconds) {
      alerts.push({
        code: 'QUEUE_STUCK',
        severity: queue.oldestQueuedSeconds >= thresholds.stuckQueueSeconds * 2 ? 'critical' : 'warning',
        message: 'The oldest queued run has waited longer than the documented threshold; check worker health and leases.',
        observed: `${queue.oldestQueuedSeconds} s`,
        threshold: `${thresholds.stuckQueueSeconds} s`,
      });
    }
    if (queue.expiredLeases > 0) {
      alerts.push({
        code: 'RUN_LEASE_EXPIRED',
        severity: 'critical',
        message: 'One or more runs hold an expired lease; the worker is lost or stalled and the reaper must recover them.',
        observed: `${queue.expiredLeases} run(s)`,
      });
    }
    if (queue.recentFailureCount >= thresholds.repeatedFailureCount) {
      alerts.push({
        code: 'REPEATED_RUN_FAILURES',
        severity: 'warning',
        message: 'Repeated run failures inside the window suggest a provider, credential or configuration problem.',
        observed: `${queue.recentFailureCount} failure(s)`,
        threshold: `${thresholds.repeatedFailureCount}`,
      });
    }
    if (queue.running + queue.testing > 0 && queue.activeWorkers.length === 0) {
      alerts.push({
        code: 'WORKER_SILENT',
        severity: 'critical',
        message: 'Runs are RUNNING/TESTING but no worker holds a live lease.',
        observed: `${queue.running + queue.testing} run(s)`,
      });
    }
  }
  return alerts;
}

export function formatOperationalLog(input: {
  level: OperationalLevel;
  event: string;
  service?: string;
  fields?: Record<string, unknown>;
  secrets?: readonly string[];
  now?: Date;
}): string {
  const redactedFields = redact(input.fields ?? {}, input.secrets ?? []) as Record<string, unknown>;
  const message = typeof redactedFields.message === 'string' ? redactedFields.message : input.event;
  return JSON.stringify({
    ...redactedFields,
    timestamp: (input.now ?? new Date()).toISOString(),
    level: input.level,
    service: input.service ?? 'orbit',
    event: input.event,
    message,
  });
}

/** Credential values an operator process may hold, never their names or non-secret config. */
export function secretValuesFromEnvironment(env: NodeJS.ProcessEnv = process.env): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (value && /(?:PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)/i.test(key)) secrets.push(value);
  }
  for (const name of (env.ORBIT_FA_CREDENTIAL_ENV ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    const value = env[name];
    if (value) secrets.push(value);
  }
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl) {
    try {
      const password = new URL(databaseUrl).password;
      if (password) secrets.push(decodeURIComponent(password));
    } catch {
      /* Configuration validation reports malformed URLs. */
    }
  }
  return [...new Set(secrets)].filter((value) => value.length >= 4);
}

export interface SupportBundleInput {
  generatedAt: string;
  appVersion: string;
  database: { reachable: boolean; latencyMs?: number; error?: string };
  schema: { applied: readonly string[]; available: readonly string[]; compatibility?: string };
  queue: QueueSummary;
  failures: readonly { runId: string; category: string; retryable?: boolean; message: string; updatedAt?: string }[];
  workers: readonly { id: string; activeRuns: number; leaseUntil?: string | null }[];
  disk: readonly { path: string; freeBytes: number | null; error?: string }[];
  repositories: { count: number };
  backups: { count: number; latestCreatedAt?: string | null };
  config: {
    deploymentProfile: string;
    agentMode: string;
    outputMode?: string;
    credentialNames: readonly string[];
    cookieSecure?: boolean;
    trustProxy?: boolean;
  };
}

export interface SupportBundle {
  format: 'orbit-support-bundle';
  formatVersion: 1;
  generatedAt: string;
  appVersion: string;
  database: { reachable: boolean; latencyMs: number | null; error: string | null };
  schema: { applied: string[]; available: string[]; compatibility: string | null };
  queue: QueueSummary;
  failures: { runId: string; category: string; retryable: boolean | null; message: string; updatedAt: string | null }[];
  workers: { id: string; activeRuns: number; leaseUntil: string | null }[];
  disk: { path: string; freeBytes: number | null; error: string | null }[];
  repositories: { count: number };
  backups: { count: number; latestCreatedAt: string | null };
  config: {
    deploymentProfile: string;
    agentMode: string;
    outputMode: string | null;
    credentialNames: string[];
    cookieSecure: boolean | null;
    trustProxy: boolean | null;
  };
}

/**
 * Builds the support bundle from an explicit allowlist of fields. Repository
 * contents, diffs, story text, cookies, session tokens and provider credentials
 * have no field here, so they cannot be included by accident; every string is
 * additionally redacted.
 */
export function buildSupportBundle(input: SupportBundleInput, secrets: readonly string[] = []): SupportBundle {
  // Redaction keeps a connection-string scheme visible (postgresql://[REDACTED]@host).
  // A support bundle should not carry the host or database either, so remove the
  // whole connection string after the credential redaction.
  const connectionString = /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?):\/\/[^\s"']+/gi;
  const text = (value: string | null | undefined): string | null =>
    value === null || value === undefined ? null : redactText(value, secrets).replace(connectionString, '[REDACTED_URL]');
  return {
    format: 'orbit-support-bundle',
    formatVersion: 1,
    generatedAt: input.generatedAt,
    appVersion: input.appVersion,
    database: { reachable: input.database.reachable, latencyMs: input.database.latencyMs ?? null, error: text(input.database.error) },
    schema: {
      applied: input.schema.applied.map((name) => redactText(name, secrets)),
      available: input.schema.available.map((name) => redactText(name, secrets)),
      compatibility: text(input.schema.compatibility),
    },
    queue: redact(input.queue, secrets),
    failures: input.failures.slice(0, 50).map((failure) => ({
      runId: failure.runId,
      category: failure.category,
      retryable: failure.retryable ?? null,
      message: text(failure.message)?.slice(0, 2_000) ?? '',
      updatedAt: failure.updatedAt ?? null,
    })),
    workers: input.workers.slice(0, 50).map((worker) => ({
      id: redactText(worker.id, secrets),
      activeRuns: worker.activeRuns,
      leaseUntil: worker.leaseUntil ?? null,
    })),
    disk: input.disk.slice(0, 20).map((entry) => ({ path: redactText(entry.path, secrets), freeBytes: entry.freeBytes, error: text(entry.error) })),
    repositories: { count: input.repositories.count },
    backups: { count: input.backups.count, latestCreatedAt: input.backups.latestCreatedAt ?? null },
    config: {
      deploymentProfile: input.config.deploymentProfile,
      agentMode: input.config.agentMode,
      outputMode: input.config.outputMode ?? null,
      credentialNames: input.config.credentialNames.map((name) => redactText(name, secrets)),
      cookieSecure: input.config.cookieSecure ?? null,
      trustProxy: input.config.trustProxy ?? null,
    },
  };
}
