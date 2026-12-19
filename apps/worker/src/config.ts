import { z } from 'zod';

const workerConfigSchema = z
  .object({
    databaseUrl: z
      .string()
      .url()
      .refine((value) => new URL(value).protocol === 'postgresql:', 'Must use the postgresql:// protocol'),
    agentMode: z.enum(['fake', 'fa']).default('fake'),
    pollIntervalMs: z.number().int().min(50).max(60_000).default(250),
    runTimeoutMs: z.number().int().min(1_000).max(600_000).default(120_000),
    leaseSeconds: z.number().int().min(5).max(3_600).default(120),
    healthHost: z.string().min(1).default('0.0.0.0'),
    healthPort: z.number().int().min(1).max(65_535).default(3001),
  })
  .strict();

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

const environmentNames: Record<keyof WorkerConfig, string> = {
  databaseUrl: 'DATABASE_URL',
  agentMode: 'ORBIT_AGENT_MODE',
  pollIntervalMs: 'ORBIT_POLL_INTERVAL_MS',
  runTimeoutMs: 'ORBIT_RUN_TIMEOUT_MS',
  leaseSeconds: 'ORBIT_LEASE_SECONDS',
  healthHost: 'ORBIT_WORKER_BIND_HOST',
  healthPort: 'ORBIT_WORKER_HEALTH_PORT',
};

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const result = workerConfigSchema.safeParse({
    databaseUrl: env.DATABASE_URL,
    agentMode: env.ORBIT_AGENT_MODE ?? 'fake',
    pollIntervalMs: Number(env.ORBIT_POLL_INTERVAL_MS ?? 250),
    runTimeoutMs: Number(env.ORBIT_RUN_TIMEOUT_MS ?? 120_000),
    leaseSeconds: Number(env.ORBIT_LEASE_SECONDS ?? 120),
    healthHost: env.ORBIT_WORKER_BIND_HOST ?? '0.0.0.0',
    healthPort: Number(env.ORBIT_WORKER_HEALTH_PORT ?? 3001),
  });
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => {
    const key = issue.path[0] as keyof WorkerConfig | undefined;
    return `- ${key ? environmentNames[key] : 'Configuration'}: ${issue.message}`;
  });
  throw new Error(`Invalid worker configuration:\n${details.join('\n')}`);
}
