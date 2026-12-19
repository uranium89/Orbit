import { describe, expect, it } from 'vitest';

import { hashPassword, verifyPassword } from '../../apps/api/src/auth/password';
import { createSessionToken, hashSessionToken, SESSION_TTL_SECONDS, sessionCookieOptions } from '../../apps/api/src/auth/session';

describe('authentication primitives', () => {
  it('stores salted password hashes and verifies only the matching password', async () => {
    const first = await hashPassword('correct horse battery staple');
    const second = await hashPassword('correct horse battery staple');

    expect(first).toMatch(/^scrypt\$/);
    expect(first).not.toContain('correct horse battery staple');
    expect(second).not.toBe(first);
    await expect(verifyPassword('correct horse battery staple', first)).resolves.toBe(true);
    await expect(verifyPassword('wrong password', first)).resolves.toBe(false);
    await expect(verifyPassword('correct horse battery staple', 'not-a-hash')).resolves.toBe(false);
  });

  it('creates unpredictable session tokens and stores only their deterministic hash', () => {
    const first = createSessionToken();
    const second = createSessionToken();

    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(43);
    expect(hashSessionToken(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(first)).toBe(hashSessionToken(first));
    expect(hashSessionToken(first)).not.toBe(first);
  });

  it('uses restrictive cookie attributes and only enables Secure for HTTPS deployments', () => {
    expect(SESSION_TTL_SECONDS).toBe(12 * 60 * 60);
    expect(sessionCookieOptions(false)).toEqual({
      httpOnly: true,
      sameSite: 'strict',
      secure: false,
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });
    expect(sessionCookieOptions(true)).toMatchObject({ secure: true, httpOnly: true, sameSite: 'strict', path: '/' });
  });
});
