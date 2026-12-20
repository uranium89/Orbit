import { describe, expect, it } from 'vitest';

import { LoginThrottle } from '../../apps/api/src/auth/login-throttle';

function throttle(options: Partial<ConstructorParameters<typeof LoginThrottle>[0]> = {}) {
  let now = 0;
  const instance = new LoginThrottle({
    accountMaxFailures: 3,
    accountWindowMs: 60_000,
    addressMaxFailures: 5,
    addressWindowMs: 60_000,
    now: () => now,
    ...options,
  });
  return {
    instance,
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
  };
}

describe('account-aware login throttle', () => {
  it('locks one account across rotating client addresses without revealing whether it exists', () => {
    const { instance } = throttle();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(instance.check('Admin@Example.com', `192.0.2.${attempt}`)).toEqual({ allowed: true });
      instance.recordFailure('Admin@Example.com', `192.0.2.${attempt}`);
    }
    expect(instance.check('admin@example.com', '198.51.100.9')).toEqual({ allowed: false, retryAfterSeconds: 60 });
    // A different account from an unrelated address is unaffected.
    expect(instance.check('someone-else@example.com', '198.51.100.10')).toEqual({ allowed: true });
  });

  it('locks one address across many accounts, and a success clears only the account bucket', () => {
    const { instance } = throttle();
    for (let attempt = 0; attempt < 5; attempt += 1) instance.recordFailure(`user-${attempt}@example.com`, '203.0.113.4');
    expect(instance.check('fresh@example.com', '203.0.113.4')).toEqual({ allowed: false, retryAfterSeconds: 60 });

    instance.recordFailure('recovering@example.com', '203.0.113.5');
    instance.recordSuccess('recovering@example.com');
    expect(instance.check('recovering@example.com', '203.0.113.5')).toEqual({ allowed: true });
    // The address bucket is intentionally not cleared by a successful login.
    expect(instance.check('another@example.com', '203.0.113.5')).toEqual({ allowed: true });
  });

  it('expires windows and stays bounded under many distinct accounts', () => {
    const { instance, advance } = throttle({ maxEntries: 2 });
    instance.recordFailure('first@example.com', '192.0.2.1');
    instance.recordFailure('second@example.com', '192.0.2.2');
    instance.recordFailure('third@example.com', '192.0.2.3');
    expect(instance.size).toBeLessThanOrEqual(2);

    advance(60_001);
    expect(instance.check('first@example.com', '192.0.2.1')).toEqual({ allowed: true });
    expect(instance.size).toBe(0);
  });
});
