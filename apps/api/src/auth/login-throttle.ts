/**
 * Account-aware brute-force throttle for the login route.
 *
 * Two independent fixed windows are tracked for every failed sign-in:
 *
 * - the normalized account, so rotating client addresses cannot keep guessing
 *   one person's password; and
 * - the client address, so one host cannot spray many accounts.
 *
 * Counters are bounded and expire, and a successful sign-in clears the account
 * bucket. The throttle deliberately returns the same generic decision for
 * existing and unknown accounts, so it cannot be used to enumerate users.
 * State is per API process; a multi-instance deployment should move it to a
 * shared store (documented residual risk RR-1).
 */
export interface LoginThrottleOptions {
  accountMaxFailures: number;
  accountWindowMs: number;
  addressMaxFailures: number;
  addressWindowMs: number;
  now?: () => number;
  maxEntries?: number;
}

export type LoginThrottleDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

interface Bucket {
  failures: number;
  resetAt: number;
}

const accountKey = (account: string): string => `account:${account.trim().toLowerCase()}`;
const addressKey = (address: string): string => `address:${address}`;

export class LoginThrottle {
  private readonly options: Required<LoginThrottleOptions>;
  private readonly buckets = new Map<string, Bucket>();

  constructor(options: LoginThrottleOptions) {
    this.options = {
      now: () => Date.now(),
      maxEntries: 10_000,
      ...options,
    };
  }

  check(account: string, address: string): LoginThrottleDecision {
    const now = this.options.now();
    this.prune(now);
    const accountDecision = this.decision(accountKey(account), this.options.accountMaxFailures, now);
    if (accountDecision) return accountDecision;
    const addressDecision = this.decision(addressKey(address), this.options.addressMaxFailures, now);
    return addressDecision ?? { allowed: true };
  }

  recordFailure(account: string, address: string): void {
    const now = this.options.now();
    this.record(accountKey(account), this.options.accountMaxFailures, this.options.accountWindowMs, now);
    this.record(addressKey(address), this.options.addressMaxFailures, this.options.addressWindowMs, now);
  }

  recordSuccess(account: string): void {
    this.buckets.delete(accountKey(account));
  }

  /** Test/operator hook: forget every counter (for example after rotating credentials). */
  reset(): void {
    this.buckets.clear();
  }

  get size(): number {
    return this.buckets.size;
  }

  private decision(key: string, maxFailures: number, now: number): LoginThrottleDecision | null {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now || bucket.failures < maxFailures) return null;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }

  private record(key: string, maxFailures: number, windowMs: number, now: number): void {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.store(key, { failures: 1, resetAt: now + windowMs }, now);
      return;
    }
    existing.failures = Math.min(existing.failures + 1, maxFailures);
  }

  private store(key: string, bucket: Bucket, now: number): void {
    if (!this.buckets.has(key) && this.buckets.size >= this.options.maxEntries) {
      this.prune(now);
      if (this.buckets.size >= this.options.maxEntries) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
    }
    this.buckets.set(key, bucket);
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
