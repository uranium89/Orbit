import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8');
}

function service(compose: string, name: string): string {
  const match = compose.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-zA-Z])`, 'm'));
  return match?.[1] ?? '';
}

describe('operations image support directory', () => {
  it('pre-creates an owner-only support directory for the unprivileged node user', () => {
    const dockerfile = source('Dockerfile.ops');
    expect(dockerfile).toMatch(/mkdir -p [^\n]*\/data\/support/);
    expect(dockerfile).toMatch(/chown -R node:node \/data/);
    expect(dockerfile).toMatch(/chmod 0700 \/data\/support/);
    expect(dockerfile).toMatch(/^USER node$/m);
  });

  it('mounts the support volume in the ops profile without overriding the user', () => {
    const ops = service(source('compose.yaml'), 'ops');
    expect(ops).toContain('support:/data/support');
    expect(ops).not.toMatch(/^\s+user:\s*['"]?root/m);
  });
});
