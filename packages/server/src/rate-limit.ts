// SPDX-License-Identifier: Apache-2.0
//
// In-memory token buckets. Limits apply per server instance: behind a load
// balancer or on serverless platforms each instance counts on its own.

export interface RateLimitOptions {
  /** Requests per minute per bucket (one bucket per API key, one per client IP). */
  perMinute: number;
  /** Requests allowed at once on top of the steady rate. Default: perMinute. */
  burst?: number;
  /** Most buckets kept; the oldest is dropped beyond this. Default 10000. */
  maxBuckets?: number;
}

interface Bucket {
  tokens: number;
  updated: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly perMs: number;
  private readonly maxBuckets: number;

  constructor(
    opts: RateLimitOptions,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (!(opts.perMinute > 0)) throw new Error("perMinute must be positive");
    this.capacity = opts.burst ?? opts.perMinute;
    this.perMs = opts.perMinute / 60_000;
    this.maxBuckets = opts.maxBuckets ?? 10_000;
  }

  /** Take one token from `key`. Returns 0 when allowed, else the seconds to wait. */
  take(key: string): number {
    const t = this.now();
    let b = this.buckets.get(key);
    if (b) {
      this.buckets.delete(key);
      b.tokens = Math.min(this.capacity, b.tokens + (t - b.updated) * this.perMs);
      b.updated = t;
    } else {
      b = { tokens: this.capacity, updated: t };
      if (this.buckets.size >= this.maxBuckets) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
    }
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.max(1, Math.ceil((1 - b.tokens) / this.perMs / 1000));
  }
}
