import { z } from 'zod';

const workerConfigSchema = z.object({
  databaseUrl: z.string().startsWith('postgresql://'),
  agentMode: z.enum(['fake', 'fa']).default('fake'),
  pollIntervalMs: z.number().int().min(50).max(60_000).default(250),
  runTimeoutMs: z.number().int().min(1_000).max(600_000).default(120_000),
}).strict();

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return workerConfigSchema.parse({
    databaseUrl: env.DATABASE_URL,
    agentMode: env.ORBIT_AGENT_MODE ?? 'fake',
    pollIntervalMs: Number(env.ORBIT_POLL_INTERVAL_MS ?? 250),
    runTimeoutMs: Number(env.ORBIT_RUN_TIMEOUT_MS ?? 120_000),
  });
}
