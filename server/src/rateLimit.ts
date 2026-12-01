/**
 * Token-bucket rate limiter, keyed by client id.
 *
 * Used to stop a single misbehaving (or malicious) WebSocket client from
 * flooding the event log. Pure logic + injectable clock so tests can
 * simulate time without waiting.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; last: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Returns true when the request is allowed and consumes a token. */
  allow(key: string): boolean {
    const t = this.now();
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: this.capacity, last: t };
      this.buckets.set(key, b);
    }
    const elapsedSec = (t - b.last) / 1000;
    b.tokens = Math.min(this.capacity, b.tokens + elapsedSec * this.refillPerSec);
    b.last = t;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return true;
    }
    return false;
  }

  /** Drop idle buckets so the map cannot grow unboundedly. */
  prune(maxIdleMs = 60_000): number {
    const t = this.now();
    let removed = 0;
    for (const [k, b] of this.buckets) {
      if (t - b.last > maxIdleMs) {
        this.buckets.delete(k);
        removed++;
      }
    }
    return removed;
  }
}
