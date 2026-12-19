import { parse } from 'yaml';
import { z } from 'zod';

export const ORBIT_CONFIG_MAX_BYTES = 65_536;

const gateSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    command: z.string().trim().min(1).max(500),
    timeoutMs: z.number().int().min(1_000).max(300_000).default(30_000),
  })
  .strict();

const orbitConfigSchema = z
  .object({
    version: z.literal(1),
    gates: z.array(gateSchema).min(1).max(10),
  })
  .strict()
  .superRefine((config, context) => {
    const ids = new Set<string>();
    for (const gate of config.gates) {
      if (ids.has(gate.id)) {
        context.addIssue({ code: 'custom', message: `Duplicate gate id: ${gate.id}` });
      }
      ids.add(gate.id);
    }
  });

export type OrbitConfig = z.infer<typeof orbitConfigSchema>;
export type OrbitConfigGate = OrbitConfig['gates'][number];

export type OrbitConfigErrorCode = 'ORBIT_CONFIG_TOO_LARGE' | 'ORBIT_CONFIG_INVALID';

export interface OrbitConfigIssue {
  path: (string | number)[];
  message: string;
}

/**
 * Structured configuration failure. Every .orbit.yml boundary (API, worker,
 * CLI) can map this to a stable code instead of leaking YAML/Zod internals.
 */
export class OrbitConfigError extends Error {
  readonly code: OrbitConfigErrorCode;
  readonly issues: OrbitConfigIssue[];

  constructor(code: OrbitConfigErrorCode, message: string, issues: OrbitConfigIssue[] = []) {
    super(message);
    this.name = 'OrbitConfigError';
    this.code = code;
    this.issues = issues;
  }
}

export type OrbitConfigResult = { ok: true; config: OrbitConfig } | { ok: false; error: OrbitConfigError };

function issuePath(path: readonly PropertyKey[]): (string | number)[] {
  return path.map((segment) => (typeof segment === 'number' ? segment : String(segment)));
}

/**
 * Parses .orbit.yml without throwing. The document is untrusted repository
 * content, so size, YAML aliases and the strict version-1 shape are bounded.
 */
export function safeParseOrbitConfig(source: string): OrbitConfigResult {
  if (new TextEncoder().encode(source).byteLength > ORBIT_CONFIG_MAX_BYTES) {
    return { ok: false, error: new OrbitConfigError('ORBIT_CONFIG_TOO_LARGE', `The .orbit.yml file must be at most ${ORBIT_CONFIG_MAX_BYTES} bytes.`) };
  }
  let document: unknown;
  try {
    document = parse(source, { maxAliasCount: 20, prettyErrors: true, logLevel: 'silent' });
  } catch (error) {
    return {
      ok: false,
      error: new OrbitConfigError('ORBIT_CONFIG_INVALID', 'The .orbit.yml file is not valid YAML.', [
        { path: [], message: error instanceof Error ? (error.message.split('\n')[0] ?? 'Invalid YAML') : 'Invalid YAML' },
      ]),
    };
  }
  const result = orbitConfigSchema.safeParse(document);
  if (!result.success) {
    return {
      ok: false,
      error: new OrbitConfigError(
        'ORBIT_CONFIG_INVALID',
        'The .orbit.yml file does not match the version 1 contract.',
        result.error.issues.map((issue) => ({ path: issuePath(issue.path), message: issue.message })),
      ),
    };
  }
  return { ok: true, config: result.data };
}

/** Throws OrbitConfigError on invalid input; prefer safeParseOrbitConfig at request boundaries. */
export function parseOrbitConfig(source: string): OrbitConfig {
  const result = safeParseOrbitConfig(source);
  if (!result.ok) throw result.error;
  return result.config;
}
