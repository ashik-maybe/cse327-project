import { Elysia, t } from "elysia";
import { and, eq, sql } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import * as oidc from "openid-client";
import { authContext } from "../middleware/auth";
import { authRateLimit } from "../plugins/rate-limit";
import { dbClient } from "../db/client";
import { oauthAccounts, users } from "../db/schema";
import { createSession, cookieValue } from "../utils/session";
import { env } from "../env";
import { writeAuditLog } from "../services/audit.service";

const OAUTH_COOKIE = `${env.authCookieName}_oauth`;
const OAUTH_PENDING_TTL_SECONDS = 10 * 60;
const GOOGLE_ISSUER = new URL("https://accounts.google.com");
const GOOGLE_SCOPES = "openid email profile";

type PendingOAuth = {
  provider: "google";
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  exp: number;
};

type OAuthUser = {
  id: string;
  name: string;
  email: string;
  role: "volunteer" | "team_lead";
  mustResetPassword: boolean;
  sessionVersion: number;
};

type CookieJar = Record<string, any> | undefined;

function cookieOptions(maxAgeSeconds: number) {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.nodeEnv === "production",
    maxAge: maxAgeSeconds,
  };
}

function setCookieValue(cookie: CookieJar, name: string, value: string, maxAgeSeconds: number) {
  const target = cookie?.[name];
  if (!target) return;
  if (typeof target.set === "function") {
    target.set({ value, ...cookieOptions(maxAgeSeconds) });
    return;
  }
  target.value = value;
  // Best-effort for runtimes exposing cookie attributes directly.
  target.path = "/";
  target.httpOnly = true;
  target.sameSite = "lax";
  target.secure = env.nodeEnv === "production";
  target.maxAge = maxAgeSeconds;
}

function removeCookieValue(cookie: CookieJar, name: string) {
  const target = cookie?.[name];
  if (!target) return;
  if (typeof target.remove === "function") {
    target.remove({ path: "/", sameSite: "lax", secure: env.nodeEnv === "production", httpOnly: true });
    return;
  }
  setCookieValue(cookie, name, "", 0);
}

function setPendingOAuthCookie(cookie: CookieJar, value: string) {
  setCookieValue(cookie, OAUTH_COOKIE, value, OAUTH_PENDING_TTL_SECONDS);
}

function clearPendingOAuthCookie(cookie: CookieJar) {
  removeCookieValue(cookie, OAUTH_COOKIE);
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

function signPayload(payload: string) {
  return createHmac("sha256", env.sessionSecret).update(payload).digest("base64url");
}

function encodePending(pending: PendingOAuth) {
  const payload = Buffer.from(JSON.stringify(pending), "utf8").toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

function decodePending(value: string | undefined): PendingOAuth | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payload, provided] = parts;
  const expected = signPayload(payload);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<PendingOAuth>;
    if (parsed.provider !== "google") return null;
    if (typeof parsed.state !== "string" || !parsed.state) return null;
    if (typeof parsed.nonce !== "string" || !parsed.nonce) return null;
    if (typeof parsed.codeVerifier !== "string" || !parsed.codeVerifier) return null;
    if (typeof parsed.returnTo !== "string" || !parsed.returnTo) return null;
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) return null;
    if (parsed.exp <= Date.now()) return null;
    return {
      provider: "google",
      state: parsed.state,
      nonce: parsed.nonce,
      codeVerifier: parsed.codeVerifier,
      returnTo: parsed.returnTo,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function safeReturnTo(value: unknown) {
  if (typeof value !== "string") return "/dashboard";
  if (!value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  if (value.includes("\\") || value.includes("\0")) return "/dashboard";
  try {
    // Ensure it's a same-site path only.
    const url = new URL(value, env.appBaseUrl);
    if (url.origin !== new URL(env.appBaseUrl).origin) return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}` || "/dashboard";
  } catch {
    return "/dashboard";
  }
}

function loginErrorRedirect(message: string) {
  const url = new URL("/login", env.appBaseUrl);
  url.searchParams.set("error", message);
  return url.toString();
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function googleConfigReady() {
  return Boolean(env.googleClientId && env.googleClientSecret && env.googleRedirectUri);
}

let googleConfigPromise: Promise<oidc.Configuration> | null = null;
async function getGoogleConfig() {
  if (!googleConfigReady()) {
    throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");
  }
  if (!googleConfigPromise) {
    googleConfigPromise = oidc.discovery(GOOGLE_ISSUER, env.googleClientId, env.googleClientSecret).catch((err) => {
      // Allow retry if discovery failed transiently.
      googleConfigPromise = null;
      throw err;
    });
  }
  return googleConfigPromise;
}


function issueSessionRedirect(cookie: CookieJar, set: any, user: OAuthUser, returnTo: string) {
  const session = createSession(user.id, user.sessionVersion);
  setCookieValue(cookie, env.authCookieName, session, Math.floor(env.sessionTtlMs / 1000));
  clearPendingOAuthCookie(cookie);
  set.redirect = new URL(returnTo, env.appBaseUrl).toString();
}

function asOAuthUser(row: typeof users.$inferSelect): OAuthUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    mustResetPassword: row.mustResetPassword,
    sessionVersion: row.sessionVersion,
  };
}

async function resolveGoogleUser(claims: {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  given_name?: string;
}) {
  const provider = "google" as const;
  const providerAccountId = claims.sub;
  if (!providerAccountId) throw new Error("OAUTH_INVALID_PROFILE");

  const email = typeof claims.email === "string" ? normalizeEmail(claims.email) : null;
  const emailVerified = claims.email_verified === true;
  const displayName =
    (typeof claims.name === "string" && claims.name.trim()) ||
    (typeof claims.given_name === "string" && claims.given_name.trim()) ||
    (email ? email.split("@")[0] : "Google User");

  const resolveByLink = async () => {
    const [link] = await dbClient
      .select()
      .from(oauthAccounts)
      .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerAccountId, providerAccountId)))
      .limit(1);
    if (!link) return null;
    const [linkedUser] = await dbClient.select().from(users).where(eq(users.id, link.userId)).limit(1);
    if (!linkedUser) throw new Error("INVALID_CREDENTIALS");
    if (linkedUser.isDisabled) throw new Error("ACCOUNT_DISABLED");
    await dbClient
      .update(oauthAccounts)
      .set({
        providerEmail: email,
        providerEmailVerified: emailVerified,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(oauthAccounts.id, link.id));
    return { user: asOAuthUser(linkedUser), linked: true, created: false };
  };

  try {
    return await dbClient.transaction(async (tx) => {
      const [existingLink] = await tx
        .select()
        .from(oauthAccounts)
        .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerAccountId, providerAccountId)))
        .limit(1);

      if (existingLink) {
        const [linkedUser] = await tx.select().from(users).where(eq(users.id, existingLink.userId)).limit(1);
        if (!linkedUser) throw new Error("INVALID_CREDENTIALS");
        if (linkedUser.isDisabled) throw new Error("ACCOUNT_DISABLED");

        await tx
          .update(oauthAccounts)
          .set({
            providerEmail: email,
            providerEmailVerified: emailVerified,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(oauthAccounts.id, existingLink.id));

        return { user: asOAuthUser(linkedUser), linked: true, created: false };
      }

      if (!email || !emailVerified) {
        throw new Error("OAUTH_EMAIL_NOT_VERIFIED");
      }

      const [existingUser] = await tx
        .select()
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (existingUser) {
        if (existingUser.isDisabled) throw new Error("ACCOUNT_DISABLED");

        const [conflictingLink] = await tx
          .select({ id: oauthAccounts.id, providerAccountId: oauthAccounts.providerAccountId })
          .from(oauthAccounts)
          .where(and(eq(oauthAccounts.userId, existingUser.id), eq(oauthAccounts.provider, provider)))
          .limit(1);
        if (conflictingLink) {
          if (conflictingLink.providerAccountId === providerAccountId) {
            return { user: asOAuthUser(existingUser), linked: true, created: false };
          }
          // User already has a different Google account linked.
          throw new Error("OAUTH_LINK_CONFLICT");
        }

        await tx.insert(oauthAccounts).values({
          userId: existingUser.id,
          provider,
          providerAccountId,
          providerEmail: email,
          providerEmailVerified: emailVerified,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        });

        return { user: asOAuthUser(existingUser), linked: false, created: false };
      }

      const [createdUser] = await tx
        .insert(users)
        .values({
          name: displayName,
          email,
          passwordHash: null,
          role: "volunteer",
          mustResetPassword: false,
        })
        .returning();

      await tx.insert(oauthAccounts).values({
        userId: createdUser.id,
        provider,
        providerAccountId,
        providerEmail: email,
        providerEmailVerified: emailVerified,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      });

      return { user: asOAuthUser(createdUser), linked: false, created: true };
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    // Race: re-read winning rows for a deterministic safe outcome.
    const linked = await resolveByLink();
    if (linked) return linked;

    if (email) {
      const [existingUser] = await dbClient
        .select()
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (existingUser) {
        if (existingUser.isDisabled) throw new Error("ACCOUNT_DISABLED");
        const [userLink] = await dbClient
          .select({ providerAccountId: oauthAccounts.providerAccountId })
          .from(oauthAccounts)
          .where(and(eq(oauthAccounts.userId, existingUser.id), eq(oauthAccounts.provider, provider)))
          .limit(1);
        if (userLink && userLink.providerAccountId !== providerAccountId) {
          throw new Error("OAUTH_LINK_CONFLICT");
        }
        // If same-provider link is missing due a race shape we didn't observe, surface a safe conflict.
        if (!userLink) {
          // Try linking once more outside tx; if it conflicts again, resolveByLink will catch next request.
          try {
            await dbClient.insert(oauthAccounts).values({
              userId: existingUser.id,
              provider,
              providerAccountId,
              providerEmail: email,
              providerEmailVerified: emailVerified,
              lastLoginAt: new Date(),
              updatedAt: new Date(),
            });
            return { user: asOAuthUser(existingUser), linked: false, created: false };
          } catch (retryError) {
            if (isUniqueViolation(retryError)) {
              const linkedAfterRetry = await resolveByLink();
              if (linkedAfterRetry) return linkedAfterRetry;
              const [conflictLink] = await dbClient
                .select({ providerAccountId: oauthAccounts.providerAccountId })
                .from(oauthAccounts)
                .where(and(eq(oauthAccounts.userId, existingUser.id), eq(oauthAccounts.provider, provider)))
                .limit(1);
              if (conflictLink && conflictLink.providerAccountId !== providerAccountId) {
                throw new Error("OAUTH_LINK_CONFLICT");
              }
            }
            throw retryError;
          }
        }
      }
    }

    throw error;
  }
}

function oauthFailureMessage(error: unknown) {
  if (error instanceof Error) {
    switch (error.message) {
      case "ACCOUNT_DISABLED":
        return "Your account is disabled.";
      case "OAUTH_EMAIL_NOT_VERIFIED":
        return "Google account email is not verified.";
      case "OAUTH_LINK_CONFLICT":
        return "This account is already linked to a different Google account.";
      case "OAUTH_INVALID_PROFILE":
        return "Google login could not be completed.";
      case "GOOGLE_OAUTH_NOT_CONFIGURED":
        return "Google login is not configured.";
      case "INVALID_CREDENTIALS":
        return "Google login could not be completed.";
      default:
        break;
    }
  }
  return "Google login failed. Please try again.";
}

export const oauthRoute = new Elysia({ prefix: "/api/auth" }).use(authContext)
  .get(
    "/oauth/google/start",
    async ({ query, set, cookie }) => {
      if (!googleConfigReady()) {
        set.redirect = loginErrorRedirect("Google login is not configured.");
        return;
      }

      try {
        const config = await getGoogleConfig();
        const codeVerifier = oidc.randomPKCECodeVerifier();
        const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
        const state = oidc.randomState();
        const nonce = oidc.randomNonce();
        const returnTo = safeReturnTo(query.returnTo);

        const pending: PendingOAuth = {
          provider: "google",
          state,
          nonce,
          codeVerifier,
          returnTo,
          exp: Date.now() + OAUTH_PENDING_TTL_SECONDS * 1000,
        };

        const authUrl = oidc.buildAuthorizationUrl(config, {
          redirect_uri: env.googleRedirectUri,
          scope: GOOGLE_SCOPES,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          state,
          nonce,
        });

        setPendingOAuthCookie(cookie as CookieJar, encodePending(pending));
        set.redirect = authUrl.toString();
      } catch (error) {
        console.error("Google OAuth start failed", error);
        clearPendingOAuthCookie(cookie as CookieJar);
        set.redirect = loginErrorRedirect("Google login is temporarily unavailable.");
      }
    },
    {
      beforeHandle: authRateLimit,
      query: t.Object({
        returnTo: t.Optional(t.String()),
      }),
    },
  )
  .get(
    "/oauth/google/callback",
    async ({ request, cookie, set }) => {
      const cookieJar = cookie as CookieJar;
      const pending = decodePending(cookieValue((cookie as Record<string, unknown> | undefined)?.[OAUTH_COOKIE]));
      // Always clear pending cookie on callback attempt (one-time use).
      clearPendingOAuthCookie(cookieJar);

      if (!pending) {
        set.redirect = loginErrorRedirect("Google login session expired. Please try again.");
        return;
      }

      try {
        const config = await getGoogleConfig();
        const currentUrl = new URL(request.url);
        const callbackUrl = new URL(env.googleRedirectUri);
        callbackUrl.search = currentUrl.search;
        const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
          pkceCodeVerifier: pending.codeVerifier,
          expectedState: pending.state,
          expectedNonce: pending.nonce,
          idTokenExpected: true,
        });

        const claims = tokens.claims();
        if (!claims?.sub) {
          throw new Error("OAUTH_INVALID_PROFILE");
        }

        const result = await resolveGoogleUser({
          sub: String(claims.sub),
          email: typeof claims.email === "string" ? claims.email : undefined,
          email_verified: claims.email_verified === true,
          name: typeof claims.name === "string" ? claims.name : undefined,
          given_name: typeof claims.given_name === "string" ? claims.given_name : undefined,
        });

        await writeAuditLog({
          actorUserId: result.user.id,
          action: "auth.oauth_login_success",
          targetType: "user",
          targetId: result.user.id,
          details: { provider: "google", created: result.created, linked: result.linked },
        });

        issueSessionRedirect(cookieJar, set, result.user, pending.returnTo);
      } catch (error) {
        const message = oauthFailureMessage(error);
        // Do not leak raw provider/internal errors.
        if (!(error instanceof Error) || !["ACCOUNT_DISABLED", "OAUTH_EMAIL_NOT_VERIFIED", "OAUTH_LINK_CONFLICT", "GOOGLE_OAUTH_NOT_CONFIGURED"].includes(error.message)) {
          console.error("Google OAuth callback failed", error);
        }
        await writeAuditLog({
          action: "auth.oauth_login_failure",
          targetType: "auth",
          details: { provider: "google", reason: message },
        }).catch(() => undefined);

        clearPendingOAuthCookie(cookieJar);
        set.redirect = loginErrorRedirect(message);
      }
    },
    {
      beforeHandle: authRateLimit,
    },
  );
