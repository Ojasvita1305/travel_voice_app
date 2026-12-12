/**
 * Per-session call caps (G-10) to protect free-tier quotas. In-memory and
 * best effort: serverless instances may reset, which only makes it cheaper.
 */

const buckets = new Map<string, { count: number; reset: number }>();

export function allow(key: string, limit: number, windowMs = 60 * 60 * 1000): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now > bucket.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
