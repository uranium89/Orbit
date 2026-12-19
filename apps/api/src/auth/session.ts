import { createHash, randomBytes } from 'node:crypto';

export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export function createSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionCookieOptions(cookieSecure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: cookieSecure,
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  };
}
