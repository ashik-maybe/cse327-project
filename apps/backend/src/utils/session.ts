import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";

const SESSION_SECRET = env.sessionSecret;

function signature(userId: string, expiresAt: number) {
  return createHmac("sha256", SESSION_SECRET).update(`${userId}.${expiresAt}`).digest("base64url");
}

export function createSession(userId: string) {
  const expiresAt = Date.now() + env.sessionTtlMs;
  return `${userId}.${expiresAt}.${signature(userId, expiresAt)}`;
}

export function verifySession(value: string | undefined) {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [userId, expiresRaw, provided] = parts;
  const expiresAt = Number(expiresRaw);
  if (!userId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const expected = signature(userId, expiresAt);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return null;
  return userId;
}

export function cookieValue(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "value" in value && typeof value.value === "string") {
    return value.value;
  }
  return undefined;
}
