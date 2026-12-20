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
    // `development` keeps the localhost-friendly defaults. `production` is the
    // fail-closed HTTPS reverse-proxy profile: it refuses to start with an
    // insecure cookie or without a trusted proxy and a public HTTPS origin.
    deploymentProfile: z.enum(['development', 'production']).default('development'),
    cookieSecure: z.boolean().default(false),
    trustProxy: z.boolean().default(false),
    publicOrigin: z.string().url().optional(),
    // Account-aware brute-force controls (per hashed account and per client
    // address) and authenticated workload ceilings: mutations are bounded per
    // user, run dispatch has its own stricter per-user bucket, and safe
    // read-only requests are not count-limited (see app.ts cost classes).
    loginAccountMaxFailures: z.number().int().min(1).max(1_000).default(5),
    loginAccountWindowSeconds: z.number().int().min(1).max(86_400).default(900),
    loginAddressMaxFailures: z.number().int().min(1).max(10_000).default(20),
    loginAddressWindowSeconds: z.number().int().min(1).max(86_400).default(900),
    authenticatedRateLimitMax: z.number().int().min(1).max(1_000_000).default(600),
    dispatchRateLimitMax: z.number().int().min(1).max(100_000).default(30),
  })
  .strict()
  .superRefine((config, context) => {
    if (config.deploymentProfile !== 'production') return;
    if (!config.cookieSecure) {
      context.addIssue({
        code: 'custom',
        path: ['cookieSecure'],
        message: 'COOKIE_SECURE must be true in the production profile (the session cookie must never travel over plain HTTP).',
      });
    }
    if (!config.trustProxy) {
      context.addIssue({
        code: 'custom',
        path: ['trustProxy'],
        message: 'ORBIT_TRUST_PROXY must be true in the production profile so the HTTPS reverse proxy is the only source of client address and protocol.',
      });
    }
    if (!config.publicOrigin) {
      context.addIssue({
        code: 'custom',
        path: ['publicOrigin'],
        message: 'ORBIT_PUBLIC_ORIGIN is required in the production profile.',
      });
    } else if (!config.publicOrigin.startsWith('https://')) {
      context.addIssue({
        code: 'custom',
        path: ['publicOrigin'],
        message: 'ORBIT_PUBLIC_ORIGIN must use https:// in the production profile.',
      });
    }
  });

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
  deploymentProfile: 'ORBIT_DEPLOYMENT_PROFILE',
  cookieSecure: 'COOKIE_SECURE',
  trustProxy: 'ORBIT_TRUST_PROXY',
  publicOrigin: 'ORBIT_PUBLIC_ORIGIN',
  loginAccountMaxFailures: 'ORBIT_LOGIN_ACCOUNT_MAX_FAILURES',
  loginAccountWindowSeconds: 'ORBIT_LOGIN_ACCOUNT_WINDOW_SECONDS',
  loginAddressMaxFailures: 'ORBIT_LOGIN_ADDRESS_MAX_FAILURES',
  loginAddressWindowSeconds: 'ORBIT_LOGIN_ADDRESS_WINDOW_SECONDS',
  authenticatedRateLimitMax: 'ORBIT_AUTHENTICATED_RATE_LIMIT_MAX',
  dispatchRateLimitMax: 'ORBIT_DISPATCH_RATE_LIMIT_MAX',
};

function booleanEnvironment(name: string, value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`Invalid API configuration:\n- ${name}: Must be "true" or "false".`);
}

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
    deploymentProfile: env.ORBIT_DEPLOYMENT_PROFILE ?? 'development',
    cookieSecure: booleanEnvironment('COOKIE_SECURE', env.COOKIE_SECURE, false),
    trustProxy: booleanEnvironment('ORBIT_TRUST_PROXY', env.ORBIT_TRUST_PROXY, false),
    publicOrigin: env.ORBIT_PUBLIC_ORIGIN,
    loginAccountMaxFailures: Number(env.ORBIT_LOGIN_ACCOUNT_MAX_FAILURES ?? 5),
    loginAccountWindowSeconds: Number(env.ORBIT_LOGIN_ACCOUNT_WINDOW_SECONDS ?? 900),
    loginAddressMaxFailures: Number(env.ORBIT_LOGIN_ADDRESS_MAX_FAILURES ?? 20),
    loginAddressWindowSeconds: Number(env.ORBIT_LOGIN_ADDRESS_WINDOW_SECONDS ?? 900),
    authenticatedRateLimitMax: Number(env.ORBIT_AUTHENTICATED_RATE_LIMIT_MAX ?? 600),
    dispatchRateLimitMax: Number(env.ORBIT_DISPATCH_RATE_LIMIT_MAX ?? 30),
  });
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => {
    const key = issue.path[0] as keyof AppConfig | undefined;
    return `- ${key ? environmentNames[key] : 'Configuration'}: ${issue.message}`;
  });
  throw new Error(`Invalid API configuration:\n${details.join('\n')}`);
}
