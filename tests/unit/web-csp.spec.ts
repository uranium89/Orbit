import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The browser CSP is served by two independent nginx configurations: the
 * default Compose profile and the production HTTPS ingress. They must stay in
 * sync, and the style relaxation needed by Radix inline positioning must
 * never leak into script execution.
 */
function contentSecurityPolicy(path: string): string {
  const configuration = readFileSync(resolve(process.cwd(), path), 'utf8');
  const match = /add_header Content-Security-Policy "([^"]+)" always;/.exec(configuration);
  if (!match?.[1]) throw new Error(`No Content-Security-Policy in ${path}`);
  return match[1];
}

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (!name) throw new Error(`Empty CSP directive in: ${policy}`);
      return [name, sources.join(' ')];
    }),
  );
}

const configurations = ['apps/web/nginx.conf', 'deploy/nginx/https.conf'];

describe('browser Content-Security-Policy', () => {
  it('keeps the default Compose and production HTTPS policies identical', () => {
    const [first, ...rest] = configurations.map(contentSecurityPolicy);
    for (const policy of rest) expect(policy).toBe(first);
  });

  it.each(configurations)('%s keeps scripts strict and only relaxes styles for inline positioning', (path) => {
    const policy = directives(contentSecurityPolicy(path));

    expect(policy.get('default-src')).toBe("'self'");
    expect(policy.get('script-src')).toBe("'self'");
    expect(policy.get('style-src')).toBe("'self' 'unsafe-inline'");
    expect(policy.get('connect-src')).toBe("'self'");
    expect(policy.get('img-src')).toBe("'self' data:");
    expect(policy.get('font-src')).toBe("'self'");
    expect(policy.get('object-src')).toBe("'none'");
    expect(policy.get('base-uri')).toBe("'none'");
    expect(policy.get('frame-ancestors')).toBe("'none'");
    expect(policy.get('form-action')).toBe("'self'");

    expect(policy.get('script-src')).not.toContain('unsafe-inline');
    expect(policy.get('script-src')).not.toContain('unsafe-eval');
    expect(policy.get('default-src')).not.toContain('unsafe-inline');
    expect(policy.get('object-src')).not.toContain('*');
  });
});
