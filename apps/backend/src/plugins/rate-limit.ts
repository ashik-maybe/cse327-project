import { env } from "../env";

type RateLimitBucket = { count: number; resetAt: number };

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const SWEEP_THRESHOLD = 1000;

export function createRateLimiter(maxAttempts: number = MAX_ATTEMPTS, windowMs: number = WINDOW_MS) {
  const buckets = new Map<string, RateLimitBucket>();

  function sweep(now: number) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  return function rateLimitBeforeHandle({ request, server, set }: any) {
    const now = Date.now();
    if (buckets.size > SWEEP_THRESHOLD) sweep(now);

    // X-Forwarded-For is client-controlled unless a trusted proxy sets it.
    const forwarded = env.trustProxy
      ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      : undefined;
    const socket = server?.requestIP?.(request)?.address;
    const ip = forwarded ?? socket ?? "unknown";

    let bucket = buckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    }
    bucket.count += 1;

    if (bucket.count > maxAttempts) {
      set.status = 429;
      return { error: { message: "Too many attempts", code: "RATE_LIMITED" } };
    }
  };
}

export const authRateLimit = createRateLimiter();

// Per-user limiter for cost-bearing AI routes. Falls back to the client IP when
// the route is somehow reached without a session.
export function createUserRateLimiter(maxAttempts = 30, windowMs = WINDOW_MS) {
  const buckets = new Map<string, RateLimitBucket>();

  function sweep(now: number) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  return function userRateLimitBeforeHandle({ user, request, server, set }: any) {
    const now = Date.now();
    if (buckets.size > SWEEP_THRESHOLD) sweep(now);

    const forwarded = env.trustProxy
      ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      : undefined;
    const socket = server?.requestIP?.(request)?.address;
    const key = user?.id ?? forwarded ?? socket ?? "unknown";

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > maxAttempts) {
      set.status = 429;
      return { error: { message: "Too many AI requests", code: "RATE_LIMITED" } };
    }
  };
}

export const aiRateLimit = createUserRateLimiter();
