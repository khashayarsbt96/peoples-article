/**
 * Minimal fixed-window rate limiter kept in memory. Good enough for a single
 * instance and local development; replace with a shared store (for example a
 * Postgres table or Upstash) before the public launch, since serverless
 * instances do not share memory.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
