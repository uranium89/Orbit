import { z } from 'zod';

const configSchema = z
  .object({
    databaseUrl: z
      .string()
      .url()
      .refine((value) => new URL(value).protocol === 'postgresql:', 'Must use the postgresql:// protocol'),
    adminEmail: z.string().email(),
    adminPassword: z.string().min(12).max(1024),
    sessionSecret: z.string().min(32).max(1024),
    repositoryRoot: z.string().min(1),
    agentMode: z.enum(['fake', 'fa']),
    host: z.string().min(1).default('0.0.0.0'),
    port: z.number().int().min(1).max(65_535).default(3000),
    cookieSecure: z.boolean().default(false),
  })
  .strict();

export type AppConfig = z.infer<typeof configSchema>;

const environmentNames: Record<keyof AppConfig, string> = {
  databaseUrl: 'DATABASE_URL',
  adminEmail: 'ORBIT_ADMIN_EMAIL',
  adminPassword: 'ORBIT_ADMIN_PASSWORD',
  sessionSecret: 'ORBIT_SESSION_SECRET',
  repositoryRoot: 'ORBIT_REPOSITORY_ROOT',
  agentMode: 'ORBIT_AGENT_MODE',
  host: 'ORBIT_BIND_HOST',
  port: 'PORT',
  cookieSecure: 'COOKIE_SECURE',
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = configSchema.safeParse({
    databaseUrl: env.DATABASE_URL,
    adminEmail: env.ORBIT_ADMIN_EMAIL,
    adminPassword: env.ORBIT_ADMIN_PASSWORD,
    sessionSecret: env.ORBIT_SESSION_SECRET,
    repositoryRoot: env.ORBIT_REPOSITORY_ROOT ?? '/data/repositories',
    agentMode: env.ORBIT_AGENT_MODE ?? 'fake',
    host: env.ORBIT_BIND_HOST ?? '0.0.0.0',
    port: Number(env.PORT ?? 3000),
    cookieSecure: env.COOKIE_SECURE === 'true',
  });
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => {
    const key = issue.path[0] as keyof AppConfig | undefined;
    return `- ${key ? environmentNames[key] : 'Configuration'}: ${issue.message}`;
  });
  throw new Error(`Invalid API configuration:\n${details.join('\n')}`);
}
