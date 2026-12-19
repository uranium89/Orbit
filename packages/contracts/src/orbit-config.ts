import { parse } from 'yaml';
import { z } from 'zod';

const gateSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  command: z.string().trim().min(1).max(500),
  timeoutMs: z.number().int().min(1_000).max(300_000).default(30_000),
}).strict();

const orbitConfigSchema = z.object({
  version: z.literal(1),
  gates: z.array(gateSchema).min(1).max(10),
}).strict().superRefine((config, context) => {
  const ids = new Set<string>();
  for (const gate of config.gates) {
    if (ids.has(gate.id)) {
      context.addIssue({ code: 'custom', message: `Duplicate gate id: ${gate.id}` });
    }
    ids.add(gate.id);
  }
});

export type OrbitConfig = z.infer<typeof orbitConfigSchema>;

export function parseOrbitConfig(source: string): OrbitConfig {
  if (new TextEncoder().encode(source).byteLength > 65_536) {
    throw new Error('ORBIT_CONFIG_TOO_LARGE');
  }
  const document = parse(source, { maxAliasCount: 20, prettyErrors: true });
  return orbitConfigSchema.parse(document);
}
