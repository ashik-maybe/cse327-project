import { eq, sql } from "drizzle-orm";
import { dbClient } from "../db/client";
import { rateLimits } from "../db/schema";
import { clientKey } from "./rate-limit-key";
export { clientKey };

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

/** Atomic fixed-window counter shared by every API replica through Postgres. */
async function consume(key: string, maxAttempts: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const windowIndex = Math.floor(now / windowMs);
  const bucketKey = `${key}:${windowIndex}`;

  await dbClient
    .insert(rateLimits)
    .values({ key: bucketKey, windowStart: new Date(windowIndex * windowMs), count: 1 })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: { count: sql`${rateLimits.count} + 1` },
    });

  const [row] = await dbClient
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.key, bucketKey))
    .limit(1);

  // Opportunistic cleanup keeps the table bounded without a background job.
  // Bind an ISO string (not a Date object): postgres.js prepared statements
  // cannot serialize a raw Date parameter here.
  if (Math.random() < 0.01) {
    const cutoff = new Date(now - windowMs * 2).toISOString();
    await dbClient
      .delete(rateLimits)
      .where(sql`${rateLimits.windowStart} < ${cutoff}::timestamptz`);
  }

  return (row?.count ?? 0) <= maxAttempts;
}

export function createRateLimiter(
  maxAttempts: number = MAX_ATTEMPTS,
  windowMs: number = WINDOW_MS,
  keyPrefix: string = "",
) {
  return async function rateLimitBeforeHandle({ request, server, set }: any) {
    const client = clientKey(request, server);
    // A prefix gives an endpoint its own bucket namespace while keeping the
    // default key byte-for-byte unchanged for existing limiters.
    const key = keyPrefix ? `${keyPrefix}:${client}` : client;
    const allowed = await consume(key, maxAttempts, windowMs);
    if (!allowed) {
      set.status = 429;
      return { error: { message: "Too many attempts", code: "RATE_LIMITED" } };
    }
  };
}

export function createUserRateLimiter(maxAttempts = 30, windowMs = WINDOW_MS) {
  return async function userRateLimitBeforeHandle({ user, request, server, set }: any) {
    const key = user?.id ?? clientKey(request, server);
    const allowed = await consume(key, maxAttempts, windowMs);
    if (!allowed) {
      set.status = 429;
      return { error: { message: "Too many AI requests", code: "RATE_LIMITED" } };
    }
  };
}

/**
 * Per-account throttle layered on top of the per-IP auth limiter, so
 * distributed attempts against a single account/email still hit a bound.
 * Keys on the submitted email (login/register), then the authenticated
 * user id (reset-password), then falls back to the client IP key.
 */
export function accountKey(body: unknown, user: { id?: string } | null | undefined, fallback: string): string {
  const email = (body as { email?: unknown } | null)?.email;
  if (typeof email === "string" && email.trim()) return `acct:${email.trim().toLowerCase()}`;
  if (user?.id) return `user:${user.id}`;
  return fallback;
}

export function createAccountRateLimiter(maxAttempts = MAX_ATTEMPTS, windowMs = WINDOW_MS) {
  return async function accountRateLimitBeforeHandle({ body, user, request, server, set }: any) {
    const key = accountKey(body, user, clientKey(request, server));
    const allowed = await consume(key, maxAttempts, windowMs);
    if (!allowed) {
      set.status = 429;
      return { error: { message: "Too many attempts", code: "RATE_LIMITED" } };
    }
  };
}

export const authRateLimit = createRateLimiter();
// Reset-password gets its own per-IP bucket: exhausting it with bad reset
// attempts must not lock login/register from the same client.
export const resetPasswordRateLimit = createRateLimiter(MAX_ATTEMPTS, WINDOW_MS, "reset-password");
export const authAccountRateLimit = createAccountRateLimiter();
export const aiRateLimit = createUserRateLimiter();
