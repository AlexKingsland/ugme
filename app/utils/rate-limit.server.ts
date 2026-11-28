/**
 * Simple in-memory rate limits for the public (app proxy) endpoints.
 *
 * Fixed windows per key, kept in this process — fine for one web server. If the
 * app ever runs on several instances, move the counters to Postgres or Redis.
 */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}

/** true = allowed. Counts the hit when allowed. */
export function hit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  sweep(now);
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= limit) return false;
  b.count++;
  return true;
}

/** Seconds until the key's window resets (for Retry-After). */
export function retryAfter(key: string): number {
  const b = buckets.get(key);
  return b ? Math.max(1, Math.ceil((b.resetAt - Date.now()) / 1000)) : 1;
}

/** The shopper's IP as Shopify's app proxy forwards it (first X-Forwarded-For entry). */
export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] || request.headers.get("x-real-ip") || "unknown").trim();
}

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Limits per action. Each entry: [key suffix, max hits, window]. All must pass. */
export const LIMITS = {
  // asking for upload links / finishing uploads (a customer retries a few times at most)
  upload: (shop: string, customer: string, ip: string) => [
    [`up:c:${shop}:${customer}`, 30, HOUR],
    [`up:ip:${ip}`, 60, HOUR],
  ],
  // reports from the wall (anyone, signed out)
  report: (shop: string, ip: string) => [
    [`rep:ip:${ip}`, 5, HOUR],
    [`rep:shop:${shop}`, 50, HOUR],
  ],
  // checkout pixel pings
  pixel: (shop: string, ip: string) => [[`px:ip:${shop}:${ip}`, 60, 10 * MIN]],
  // deleting / removing own posts
  remove: (shop: string, customer: string) => [[`rm:${shop}:${customer}`, 20, HOUR]],
} satisfies Record<string, (...a: string[]) => Array<[string, number, number]>>;

/** Check a set of limits; returns null when allowed, else seconds to wait. */
export function checkLimits(rules: Array<[string, number, number]>): number | null {
  for (const [key, limit, windowMs] of rules) {
    if (!hit(key, limit, windowMs)) return retryAfter(key);
  }
  return null;
}

/** For tests. */
export function resetRateLimits() {
  buckets.clear();
}
