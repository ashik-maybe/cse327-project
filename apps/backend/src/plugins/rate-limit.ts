import { eq, sql } from "drizzle-orm";
import { dbClient } from "../db/client";
import { rateLimits } from "../db/schema";
import { env } from "../env";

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
  if (Math.random() < 0.01) {
    await dbClient
      .delete(rateLimits)
      .where(sql`${rateLimits.windowStart} < ${new Date(now - windowMs * 2)}`);
  }

  return (row?.count ?? 0) <= maxAttempts;
}

function clientKey(request: Request, server?: { requestIP?: (request: Request) => { address: string } | null }): string {
  const forwarded = env.trustProxy
    ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    : undefined;
  if (forwarded) return forwarded;

  const ip = server?.requestIP?.(request)?.address?.trim();
  if (ip) return ip;

  // Last-resort fallback keeps behavior bounded without collapsing all clients
  // into one shared "unknown" bucket when an IP is unavailable.
  const ua = request.headers.get("user-agent")?.trim() || "no-ua";
  return `unknown:${ua}`;
}

export function createRateLimiter(maxAttempts: number = MAX_ATTEMPTS, windowMs: number = WINDOW_MS) {
  return async function rateLimitBeforeHandle({ request, server, set }: any) {
    const allowed = await consume(clientKey(request, server), maxAttempts, windowMs);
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

export const authRateLimit = createRateLimiter();
export const aiRateLimit = createUserRateLimiter();
