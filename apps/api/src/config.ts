import { z } from 'zod';

const configSchema = z.object({
  databaseUrl: z.string().startsWith('postgresql://'),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(12).max(1024),
  sessionSecret: z.string().min(32).max(1024),
  repositoryRoot: z.string().min(1),
  agentMode: z.enum(['fake', 'fa']),
  port: z.number().int().min(1).max(65_535).default(3000),
  cookieSecure: z.boolean().default(false),
}).strict();

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse({
    databaseUrl: env.DATABASE_URL,
    adminEmail: env.ORBIT_ADMIN_EMAIL,
    adminPassword: env.ORBIT_ADMIN_PASSWORD,
    sessionSecret: env.ORBIT_SESSION_SECRET,
    repositoryRoot: env.ORBIT_REPOSITORY_ROOT ?? '/data/repositories',
    agentMode: env.ORBIT_AGENT_MODE ?? 'fake',
    port: Number(env.PORT ?? 3000),
    cookieSecure: env.COOKIE_SECURE === 'true',
  });
}
