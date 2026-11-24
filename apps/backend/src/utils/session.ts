import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";

const SESSION_SECRET = env.sessionSecret;

export type SessionPayload = { userId: string; version: number };

function signature(userId: string, expiresAt: number, version: number) {
  return createHmac("sha256", SESSION_SECRET)
    .update(`${userId}.${expiresAt}.${version}`)
    .digest("base64url");
}

export function createSession(userId: string, version: number) {
  const expiresAt = Date.now() + env.sessionTtlMs;
  return `${userId}.${expiresAt}.${version}.${signature(userId, expiresAt, version)}`;
}

export function verifySession(value: string | undefined): SessionPayload | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [userId, expiresRaw, versionRaw, provided] = parts;
  const expiresAt = Number(expiresRaw);
  const version = Number(versionRaw);
  if (
    !userId ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= Date.now() ||
    !Number.isInteger(version) ||
    version < 0
  ) {
    return null;
  }
  const expected = signature(userId, expiresAt, version);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return null;
  return { userId, version };
}

export function cookieValue(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "value" in value && typeof value.value === "string") {
    return value.value;
  }
  return undefined;
}
