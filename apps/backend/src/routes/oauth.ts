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
import { AppError } from "../utils/errors";

export const OAUTH_COOKIE = `${env.authCookieName}_oauth`;
export const OAUTH_PENDING_TTL_SECONDS = 10 * 60;
// Bound every provider HTTP call so a hung upstream cannot hold callback
// requests (and their connections) indefinitely.
const OAUTH_FETCH_TIMEOUT_MS = 10_000;

const fetchWithTimeout: oidc.CustomFetch = (input, init) => {
  const timeoutSignal = AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS);
  const anySignal = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  const signal = init?.signal ? (anySignal ? anySignal([init.signal, timeoutSignal]) : init.signal) : timeoutSignal;
  return fetch(input, {
    method: init?.method,
    headers: init?.headers,
    body: init?.body as BodyInit | undefined,
    signal,
  });
};

const GOOGLE_ISSUER = new URL("https://accounts.google.com");
const GOOGLE_SCOPES = "openid email profile";
const FACEBOOK_SCOPES = "email,public_profile";
const GITHUB_SCOPES = "read:user user:email";

export type OAuthProvider = "google" | "facebook" | "github";

export type PendingOAuth = {
  provider: OAuthProvider;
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

function appendSetCookie(set: any, value: string) {
  const prev = set.headers["set-cookie"] ?? set.headers["Set-Cookie"];
  if (!prev) {
    set.headers["set-cookie"] = value;
    return;
  }
  if (Array.isArray(prev)) {
    set.headers["set-cookie"] = [...prev, value];
    return;
  }
  set.headers["set-cookie"] = [String(prev), value];
}

function sessionCookieHeader(value: string, maxAgeSeconds: number) {
  const secure = env.nodeEnv === "production" ? "; Secure" : "";
  return `${env.authCookieName}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function pendingCookieHeader(value: string, maxAgeSeconds: number) {
  const secure = env.nodeEnv === "production" ? "; Secure" : "";
  return `${OAUTH_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function setPendingOAuthCookie(_cookie: CookieJar, set: any, value: string) {
  appendSetCookie(set, pendingCookieHeader(value, OAUTH_PENDING_TTL_SECONDS));
}

function clearPendingOAuthCookie(_cookie: CookieJar, set: any) {
  appendSetCookie(set, pendingCookieHeader("", 0));
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

function signPayload(payload: string) {
  return createHmac("sha256", env.sessionSecret).update(payload).digest("base64url");
}

export function encodePending(pending: PendingOAuth) {
  const payload = Buffer.from(JSON.stringify(pending), "utf8").toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

export function decodePending(value: string | undefined): PendingOAuth | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payload, provided] = parts;
  const expected = signPayload(payload);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<PendingOAuth>;
    if (parsed.provider !== "google" && parsed.provider !== "facebook" && parsed.provider !== "github") return null;
    if (typeof parsed.state !== "string" || !parsed.state) return null;
    if (typeof parsed.returnTo !== "string" || !parsed.returnTo) return null;
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) return null;
    if (parsed.exp <= Date.now()) return null;

    const nonce = typeof parsed.nonce === "string" ? parsed.nonce : "";
    const codeVerifier = typeof parsed.codeVerifier === "string" ? parsed.codeVerifier : "";
    if (parsed.provider === "google") {
      if (!nonce || !codeVerifier) return null;
    }

    return {
      provider: parsed.provider,
      state: parsed.state,
      nonce,
      codeVerifier,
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

function loginErrorRedirect(code: string) {
  const url = new URL("/login", env.appBaseUrl);
  url.searchParams.set("error", code);
  return url.toString();
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function googleConfigReady() {
  return Boolean(env.googleClientId && env.googleClientSecret && env.googleRedirectUri);
}

function facebookConfigReady() {
  return Boolean(env.facebookAppId && env.facebookAppSecret && env.facebookRedirectUri);
}

function githubConfigReady() {
  return Boolean(env.githubClientId && env.githubClientSecret && env.githubRedirectUri);
}

function facebookGraphBase() {
  const version = env.facebookApiVersion.startsWith("v") ? env.facebookApiVersion : `v${env.facebookApiVersion}`;
  return `https://graph.facebook.com/${version}`;
}

let googleConfigPromise: Promise<oidc.Configuration> | null = null;
export function resetGoogleDiscoveryForTests() {
  googleConfigPromise = null;
}
async function getGoogleConfig() {
  if (!googleConfigReady()) {
    throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");
  }
  if (!googleConfigPromise) {
    // customFetch propagates to the Configuration, bounding discovery and
    // all later token/userinfo requests with the same timeout.
    googleConfigPromise = oidc.discovery(GOOGLE_ISSUER, env.googleClientId, env.googleClientSecret, undefined, {
      [oidc.customFetch]: fetchWithTimeout,
    }).catch((err) => {
      // Allow retry if discovery failed transiently.
      googleConfigPromise = null;
      throw err;
    });
  }
  return googleConfigPromise;
}

function issueSessionRedirect(cookie: CookieJar, set: any, user: OAuthUser, returnTo: string) {
  const session = createSession(user.id, user.sessionVersion);
  appendSetCookie(set, sessionCookieHeader(session, Math.floor(env.sessionTtlMs / 1000)));
  clearPendingOAuthCookie(cookie, set);
  // Re-sanitize at callback time (defense in depth; the pending cookie is
  // signed, but the redirect target must never trust stored input blindly).
  const __redirectUrl = new URL(safeReturnTo(returnTo), env.appBaseUrl).toString();
  set.status = 302;
  set.headers["location"] = __redirectUrl;
  set.redirect = __redirectUrl;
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
export async function resolveGoogleUser(claims: {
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
    if (linkedUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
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
        if (linkedUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");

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
        if (existingUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");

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

        // Binding a Google identity to a pre-existing local account purely
        // because the emails match is opt-in (GOOGLE_AUTO_LINK_EXISTING_EMAIL,
        // default off): control of the Google identity for that email must
        // not silently take over an existing password account.
        if (!env.googleAutoLinkExistingEmail) {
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
        if (existingUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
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
          if (!env.googleAutoLinkExistingEmail) {
            throw new Error("OAUTH_LINK_CONFLICT");
          }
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
export async function resolveFacebookUser(profile: { id: string; email?: string | null; name?: string | null }) {
  const provider = "facebook" as const;
  const providerAccountId = profile.id.trim();
  if (!providerAccountId) throw new Error("OAUTH_INVALID_PROFILE");

  const email = typeof profile.email === "string" && profile.email.trim() ? normalizeEmail(profile.email) : null;
  const displayName =
    (typeof profile.name === "string" && profile.name.trim()) ||
    (email ? email.split("@")[0] : "Facebook User");

  const resolveByLink = async () => {
    const [link] = await dbClient
      .select()
      .from(oauthAccounts)
      .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerAccountId, providerAccountId)))
      .limit(1);
    if (!link) return null;
    const [linkedUser] = await dbClient.select().from(users).where(eq(users.id, link.userId)).limit(1);
    if (!linkedUser) throw new Error("INVALID_CREDENTIALS");
    if (linkedUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
    await dbClient
      .update(oauthAccounts)
      .set({
        providerEmail: email,
        // Facebook does not provide a verified-email guarantee we can rely on.
        providerEmailVerified: false,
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
        if (linkedUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");

        await tx
          .update(oauthAccounts)
          .set({
            providerEmail: email,
            providerEmailVerified: false,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(oauthAccounts.id, existingLink.id));

        return { user: asOAuthUser(linkedUser), linked: true, created: false };
      }

      // No existing Facebook link. Never auto-link by email (Facebook email not verified).
      if (!email) {
        throw new Error("OAUTH_FACEBOOK_EMAIL_REQUIRED");
      }

      // If a local account already owns this email, do NOT auto-link it.
      const [existingUser] = await tx
        .select({ id: users.id, isDisabled: users.isDisabled })
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (existingUser) {
        if (existingUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
        throw new Error("OAUTH_FACEBOOK_EMAIL_CONFLICT");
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
        providerEmailVerified: false,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      });

      return { user: asOAuthUser(createdUser), linked: false, created: true };
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    // Race: same Facebook identity may have been linked concurrently.
    const linked = await resolveByLink();
    if (linked) return linked;

    // Email unique conflict means an existing local account owns the email.
    // Never auto-link Facebook by email.
    if (email) {
      const [existingUser] = await dbClient
        .select({ id: users.id, isDisabled: users.isDisabled })
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (existingUser) {
        if (existingUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
        throw new Error("OAUTH_FACEBOOK_EMAIL_CONFLICT");
      }
    }

    throw error;
  }
}

export async function resolveGitHubUser(profile: {
  id: string;
  email?: string | null;
  emailVerified: boolean;
  name?: string | null;
  login?: string | null;
}) {
  const provider = "github" as const;
  const providerAccountId = profile.id.trim();
  if (!providerAccountId) throw new Error("OAUTH_INVALID_PROFILE");

  const email = typeof profile.email === "string" && profile.email.trim() ? normalizeEmail(profile.email) : null;
  const emailVerified = profile.emailVerified === true;
  const displayName =
    (typeof profile.name === "string" && profile.name.trim()) ||
    (typeof profile.login === "string" && profile.login.trim()) ||
    (email ? email.split("@")[0] : "GitHub User");

  const resolveByLink = async () => {
    const [link] = await dbClient
      .select()
      .from(oauthAccounts)
      .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerAccountId, providerAccountId)))
      .limit(1);
    if (!link) return null;
    const [linkedUser] = await dbClient.select().from(users).where(eq(users.id, link.userId)).limit(1);
    if (!linkedUser) throw new Error("INVALID_CREDENTIALS");
    if (linkedUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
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
        if (linkedUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");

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

      // No existing GitHub link. Never auto-link by email.
      if (!email) {
        throw new Error("OAUTH_GITHUB_EMAIL_REQUIRED");
      }
      if (!emailVerified) {
        throw new Error("OAUTH_EMAIL_NOT_VERIFIED");
      }

      const [existingUser] = await tx
        .select({ id: users.id, isDisabled: users.isDisabled })
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (existingUser) {
        if (existingUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
        throw new Error("OAUTH_GITHUB_EMAIL_CONFLICT");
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
        providerEmailVerified: true,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      });

      return { user: asOAuthUser(createdUser), linked: false, created: true };
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    // Race: same GitHub identity may have been linked concurrently.
    const linked = await resolveByLink();
    if (linked) return linked;

    // Email unique conflict means an existing local account owns the email.
    // Never auto-link GitHub by email.
    if (email) {
      const [existingUser] = await dbClient
        .select({ id: users.id, isDisabled: users.isDisabled })
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (existingUser) {
        if (existingUser.isDisabled) throw new AppError("ACCOUNT_DISABLED");
        throw new Error("OAUTH_GITHUB_EMAIL_CONFLICT");
      }
    }

    throw error;
  }
}
function oauthErrorCode(error: unknown) {
  if (error instanceof AppError) return error.code;
  if (error instanceof Error) return error.message;
  return null;
}

function oauthFailureCode(_provider: OAuthProvider, error: unknown) {
  const code = oauthErrorCode(error);
  switch (code) {
    case "ACCOUNT_DISABLED":
      return "oauth_account_disabled";
    case "OAUTH_EMAIL_NOT_VERIFIED":
      return "oauth_unverified_email";
    case "OAUTH_LINK_CONFLICT":
      return "oauth_link_conflict";
    case "OAUTH_FACEBOOK_EMAIL_REQUIRED":
    case "OAUTH_GITHUB_EMAIL_REQUIRED":
      return "oauth_email_missing";
    case "OAUTH_FACEBOOK_EMAIL_CONFLICT":
      return "oauth_facebook_email_conflict";
    case "OAUTH_GITHUB_EMAIL_CONFLICT":
      return "oauth_github_email_conflict";
    case "OAUTH_CANCELLED":
      return "oauth_cancelled";
    case "OAUTH_STATE_MISMATCH":
      return "oauth_state_invalid";
    case "GOOGLE_OAUTH_NOT_CONFIGURED":
    case "FACEBOOK_OAUTH_NOT_CONFIGURED":
    case "GITHUB_OAUTH_NOT_CONFIGURED":
      return "oauth_not_configured";
    case "OAUTH_INVALID_PROFILE":
    case "INVALID_CREDENTIALS":
    default:
      return "oauth_failed";
  }
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => null)) as T | null;
  if (!data) {
    throw new Error("OAUTH_INVALID_RESPONSE");
  }
  return data;
}

async function exchangeFacebookCode(code: string) {
  const endpoint = `${facebookGraphBase()}/oauth/access_token`;
  const body = new URLSearchParams({
    client_id: env.facebookAppId,
    client_secret: env.facebookAppSecret,
    redirect_uri: env.facebookRedirectUri,
    code,
  });

  const response = await fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS),
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const data = await readJsonResponse<{ access_token?: string; error?: { message?: string } }>(response);
  if (!response.ok || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("OAUTH_TOKEN_EXCHANGE_FAILED");
  }
  return data.access_token;
}

async function fetchFacebookProfile(accessToken: string) {
  const url = new URL(`${facebookGraphBase()}/me`);
  url.searchParams.set("fields", "id,name,email");
  // Use Authorization header to avoid leaking token in query strings via logs.
  const response = await fetch(url.toString(), {
    method: "GET",
    signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS),
    headers: {
      accept: "application/json",
      authorization: `Bearer ${accessToken}`,
    },
  });
  const data = await readJsonResponse<{ id?: string | number; name?: string; email?: string; error?: { message?: string } }>(response);
  if (!response.ok || (data.id === undefined || data.id === null || String(data.id).trim() === "")) {
    throw new Error("OAUTH_INVALID_PROFILE");
  }
  return {
    id: String(data.id),
    name: typeof data.name === "string" ? data.name : null,
    email: typeof data.email === "string" ? data.email : null,
  };
}

async function exchangeGitHubCode(code: string) {
  const body = new URLSearchParams({
    client_id: env.githubClientId,
    client_secret: env.githubClientSecret,
    redirect_uri: env.githubRedirectUri,
    code,
  });

  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS),
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const data = await readJsonResponse<{ access_token?: string; error?: string; error_description?: string }>(response);
  if (data.error || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("OAUTH_TOKEN_EXCHANGE_FAILED");
  }
  return data.access_token;
}

async function fetchGitHubProfile(accessToken: string) {
  const response = await fetch("https://api.github.com/user", {
    method: "GET",
    signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS),
    headers: {
      accept: "application/json",
      authorization: `Bearer ${accessToken}`,
      "user-agent": "CampBridge",
    },
  });
  const data = await readJsonResponse<{
    id?: number | string;
    login?: string;
    name?: string | null;
    email?: string | null;
    message?: string;
  }>(response);
  const hasNumericId = typeof data.id === "number" ? Number.isFinite(data.id) : (typeof data.id === "string" && data.id.trim() !== "" && Number.isFinite(Number(data.id)));
  if (!response.ok || !hasNumericId) {
    throw new Error("OAUTH_INVALID_PROFILE");
  }
  return {
    id: String(data.id),
    login: typeof data.login === "string" && data.login.trim() ? data.login : null,
    name: typeof data.name === "string" && data.name.trim() ? data.name : null,
    email: typeof data.email === "string" && data.email.trim() ? data.email : null,
  };
}

async function fetchGitHubEmails(accessToken: string) {
  try {
    const response = await fetch("https://api.github.com/user/emails", {
      method: "GET",
      signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS),
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
        "user-agent": "CampBridge",
      },
    });
    if (!response.ok) return [] as Array<{ email: string; primary: boolean; verified: boolean }>;
    const data = (await response.json().catch(() => null)) as unknown;
    if (!Array.isArray(data)) return [] as Array<{ email: string; primary: boolean; verified: boolean }>;
    return data
      .filter((entry): entry is { email?: unknown; primary?: unknown; verified?: unknown } => typeof entry === "object" && entry !== null)
      .map((entry) => ({
        email: typeof entry.email === "string" ? normalizeEmail(entry.email) : "",
        primary: entry.primary === true,
        verified: entry.verified === true,
      }))
      .filter((entry) => entry.email.length > 0);
  } catch {
    return [] as Array<{ email: string; primary: boolean; verified: boolean }>;
  }
}
export const oauthRoute = new Elysia({ prefix: "/api/auth" }).use(authContext)
  .get(
    "/oauth/google/start",
    async ({ query, set, cookie }) => {
      if (!googleConfigReady()) {
        const __redirectUrl = loginErrorRedirect("oauth_not_configured");
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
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

        setPendingOAuthCookie(cookie as CookieJar, set, encodePending(pending));
        const __redirectUrl = authUrl.toString();
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
      } catch (error) {
        console.error("Google OAuth start failed", error);
        clearPendingOAuthCookie(cookie as CookieJar, set);
        const __redirectUrl = loginErrorRedirect("oauth_temporarily_unavailable");
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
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
      clearPendingOAuthCookie(cookieJar, set);

      if (!pending || pending.provider !== "google") {
        const __redirectUrl = loginErrorRedirect("oauth_state_invalid");
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
        return;
      }

      try {
        // Mirror the Facebook callback: an explicit provider error
        // (user cancel/deny) is a clean "cancelled", not a generic failure.
        const providerError = new URL(request.url).searchParams.get("error");
        if (providerError) {
          throw new Error(providerError === "access_denied" ? "OAUTH_CANCELLED" : "OAUTH_PROVIDER_ERROR");
        }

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

        // The account link/create already committed; an audit outage must
        // not turn a successful login into a failure.
        await writeAuditLog({
          actorUserId: result.user.id,
          action: "auth.oauth_login_success",
          targetType: "user",
          targetId: result.user.id,
          details: { provider: "google", created: result.created, linked: result.linked },
        }).catch((auditError) => console.error("OAuth success audit log failed", auditError));

        issueSessionRedirect(cookieJar, set, result.user, pending.returnTo);
      } catch (error) {
        const errorCode = oauthFailureCode("google", error);
        // Do not leak raw provider/internal errors.
        const code = oauthErrorCode(error);
        if (!code || !["ACCOUNT_DISABLED", "OAUTH_EMAIL_NOT_VERIFIED", "OAUTH_LINK_CONFLICT", "GOOGLE_OAUTH_NOT_CONFIGURED", "OAUTH_CANCELLED"].includes(code)) {
          console.error("Google OAuth callback failed", error);
        }
        await writeAuditLog({
          action: "auth.oauth_login_failure",
          targetType: "auth",
          details: { provider: "google", reason: errorCode },
        }).catch(() => undefined);

        clearPendingOAuthCookie(cookieJar, set);
        const __redirectUrl = loginErrorRedirect(errorCode);
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
      }
    },
    {
      beforeHandle: authRateLimit,
    },
  )
  .get(
    "/oauth/facebook/start",
    async ({ query, set, cookie }) => {
      if (!facebookConfigReady()) {
        const __redirectUrl = loginErrorRedirect("oauth_not_configured");
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
        return;
      }

      try {
        const state = oidc.randomState();
        const returnTo = safeReturnTo(query.returnTo);

        const pending: PendingOAuth = {
          provider: "facebook",
          state,
          nonce: "",
          codeVerifier: "",
          returnTo,
          exp: Date.now() + OAUTH_PENDING_TTL_SECONDS * 1000,
        };

        const version = env.facebookApiVersion.startsWith("v") ? env.facebookApiVersion : `v${env.facebookApiVersion}`;
        const authUrl = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
        authUrl.searchParams.set("client_id", env.facebookAppId);
        authUrl.searchParams.set("redirect_uri", env.facebookRedirectUri);
        authUrl.searchParams.set("state", state);
        authUrl.searchParams.set("scope", FACEBOOK_SCOPES);
        authUrl.searchParams.set("response_type", "code");

        setPendingOAuthCookie(cookie as CookieJar, set, encodePending(pending));
        const __redirectUrl = authUrl.toString();
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
      } catch (error) {
        console.error("Facebook OAuth start failed", error);
        clearPendingOAuthCookie(cookie as CookieJar, set);
        const __redirectUrl = loginErrorRedirect("oauth_temporarily_unavailable");
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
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
    "/oauth/facebook/callback",
    async ({ request, cookie, set }) => {
      const cookieJar = cookie as CookieJar;
      const pending = decodePending(cookieValue((cookie as Record<string, unknown> | undefined)?.[OAUTH_COOKIE]));
      // Always clear pending cookie on callback attempt (one-time use).
      clearPendingOAuthCookie(cookieJar, set);

      if (!pending || pending.provider !== "facebook") {
        const __redirectUrl = loginErrorRedirect("oauth_state_invalid");
      set.status = 302;
      set.headers["location"] = __redirectUrl;
      set.redirect = __redirectUrl;
        return;
      }

      try {
        if (!facebookConfigReady()) {
          throw new Error("FACEBOOK_OAUTH_NOT_CONFIGURED");
        }

        const currentUrl = new URL(request.url);
        const providerError = currentUrl.searchParams.get("error");
        if (providerError) {
          // User cancel/deny or provider-side error.
          throw new Error(providerError === "access_denied" ? "OAUTH_CANCELLED" : "OAUTH_PROVIDER_ERROR");
        }

        const state = currentUrl.searchParams.get("state");
        const code = currentUrl.searchParams.get("code");
        if (!state || state !== pending.state) {
          throw new Error("OAUTH_STATE_MISMATCH");
        }
        if (!code) {
          throw new Error("OAUTH_INVALID_PROFILE");
        }

        const accessToken = await exchangeFacebookCode(code);
        const profile = await fetchFacebookProfile(accessToken);

        const result = await resolveFacebookUser({
          id: profile.id,
          email: profile.email,
          name: profile.name,
        });

        await writeAuditLog({
          actorUserId: result.user.id,
          action: "auth.oauth_login_success",
          targetType: "user",
          targetId: result.user.id,
          details: { provider: "facebook", created: result.created, linked: result.linked },
        }).catch((auditError) => console.error("OAuth success audit log failed", auditError));

        issueSessionRedirect(cookieJar, set, result.user, pending.returnTo);
      } catch (error) {
        const errorCode = oauthFailureCode("facebook", error);
        // Do not leak raw provider/internal errors.
        const code = oauthErrorCode(error);
        if (
          !code ||
          ![
            "ACCOUNT_DISABLED",
            "OAUTH_FACEBOOK_EMAIL_REQUIRED",
            "OAUTH_FACEBOOK_EMAIL_CONFLICT",
            "FACEBOOK_OAUTH_NOT_CONFIGURED",
            "OAUTH_CANCELLED",
          ].includes(code)
        ) {
          console.error("Facebook OAuth callback failed", error);
        }
        await writeAuditLog({
          action: "auth.oauth_login_failure",
          targetType: "auth",
          details: { provider: "facebook", reason: errorCode },
        }).catch(() => undefined);

        clearPendingOAuthCookie(cookieJar, set);
        const __redirectUrl = loginErrorRedirect(errorCode);
        set.status = 302;
        set.headers["location"] = __redirectUrl;
        set.redirect = __redirectUrl;
      }
    },
    {
      beforeHandle: authRateLimit,
    },
  )
  .get(
    "/oauth/github/start",
    async ({ query, set, cookie }) => {
      if (!githubConfigReady()) {
        const __redirectUrl = loginErrorRedirect("oauth_not_configured");
        set.status = 302;
        set.headers["location"] = __redirectUrl;
        set.redirect = __redirectUrl;
        return;
      }

      try {
        const state = oidc.randomState();
        const returnTo = safeReturnTo(query.returnTo);

        const pending: PendingOAuth = {
          provider: "github",
          state,
          nonce: "",
          codeVerifier: "",
          returnTo,
          exp: Date.now() + OAUTH_PENDING_TTL_SECONDS * 1000,
        };

        const authUrl = new URL("https://github.com/login/oauth/authorize");
        authUrl.searchParams.set("client_id", env.githubClientId);
        authUrl.searchParams.set("redirect_uri", env.githubRedirectUri);
        authUrl.searchParams.set("scope", GITHUB_SCOPES);
        authUrl.searchParams.set("state", state);

        setPendingOAuthCookie(cookie as CookieJar, set, encodePending(pending));
        const __redirectUrl = authUrl.toString();
        set.status = 302;
        set.headers["location"] = __redirectUrl;
        set.redirect = __redirectUrl;
      } catch (error) {
        console.error("GitHub OAuth start failed", error);
        clearPendingOAuthCookie(cookie as CookieJar, set);
        const __redirectUrl = loginErrorRedirect("oauth_temporarily_unavailable");
        set.status = 302;
        set.headers["location"] = __redirectUrl;
        set.redirect = __redirectUrl;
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
    "/oauth/github/callback",
    async ({ request, cookie, set }) => {
      const cookieJar = cookie as CookieJar;
      const pending = decodePending(cookieValue((cookie as Record<string, unknown> | undefined)?.[OAUTH_COOKIE]));
      // Always clear pending cookie on callback attempt (one-time use).
      clearPendingOAuthCookie(cookieJar, set);

      if (!pending || pending.provider !== "github") {
        const __redirectUrl = loginErrorRedirect("oauth_state_invalid");
        set.status = 302;
        set.headers["location"] = __redirectUrl;
        set.redirect = __redirectUrl;
        return;
      }

      try {
        if (!githubConfigReady()) {
          throw new Error("GITHUB_OAUTH_NOT_CONFIGURED");
        }

        const currentUrl = new URL(request.url);
        const providerError = currentUrl.searchParams.get("error");
        if (providerError) {
          // User cancel/deny or provider-side error.
          throw new Error(providerError === "access_denied" ? "OAUTH_CANCELLED" : "OAUTH_PROVIDER_ERROR");
        }

        const state = currentUrl.searchParams.get("state");
        const code = currentUrl.searchParams.get("code");
        if (!state || state !== pending.state) {
          throw new Error("OAUTH_STATE_MISMATCH");
        }
        if (!code) {
          throw new Error("OAUTH_INVALID_PROFILE");
        }

        const accessToken = await exchangeGitHubCode(code);
        const profile = await fetchGitHubProfile(accessToken);

        // Fetch emails to determine a verified email. Needed when profile.email is
        // missing OR when we must confirm profile.email is verified.
        const emails = await fetchGitHubEmails(accessToken);
        const verifiedEmails = new Set(
          emails.filter((entry) => entry.verified).map((entry) => normalizeEmail(entry.email)),
        );

        const primaryVerified = emails.find((entry) => entry.primary && entry.verified)?.email ?? null;
        const firstVerified = emails.find((entry) => entry.verified)?.email ?? null;
        const effectiveEmail = profile.email ? normalizeEmail(profile.email) : (primaryVerified ?? firstVerified);
        const emailVerified = effectiveEmail ? verifiedEmails.has(normalizeEmail(effectiveEmail)) : false;

        const result = await resolveGitHubUser({
          id: profile.id,
          email: effectiveEmail,
          emailVerified,
          name: profile.name,
          login: profile.login,
        });

        await writeAuditLog({
          actorUserId: result.user.id,
          action: "auth.oauth_login_success",
          targetType: "user",
          targetId: result.user.id,
          details: { provider: "github", created: result.created, linked: result.linked },
        }).catch((auditError) => console.error("OAuth success audit log failed", auditError));

        issueSessionRedirect(cookieJar, set, result.user, pending.returnTo);
      } catch (error) {
        const errorCode = oauthFailureCode("github", error);
        // Do not leak raw provider/internal errors.
        const code = oauthErrorCode(error);
        if (
          !code ||
          ![
            "ACCOUNT_DISABLED",
            "OAUTH_EMAIL_NOT_VERIFIED",
            "OAUTH_GITHUB_EMAIL_REQUIRED",
            "OAUTH_GITHUB_EMAIL_CONFLICT",
            "GITHUB_OAUTH_NOT_CONFIGURED",
            "OAUTH_CANCELLED",
            "OAUTH_STATE_MISMATCH",
          ].includes(code)
        ) {
          console.error("GitHub OAuth callback failed", error);
        }
        await writeAuditLog({
          action: "auth.oauth_login_failure",
          targetType: "auth",
          details: { provider: "github", reason: errorCode },
        }).catch(() => undefined);

        clearPendingOAuthCookie(cookieJar, set);
        const __redirectUrl = loginErrorRedirect(errorCode);
        set.status = 302;
        set.headers["location"] = __redirectUrl;
        set.redirect = __redirectUrl;
      }
    },
    {
      beforeHandle: authRateLimit,
    },
  );
