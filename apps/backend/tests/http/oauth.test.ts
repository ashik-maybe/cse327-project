import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { call, getApp, resetDb, testDb } from "./helpers";
import { env } from "../../src/env";
import { oauthAccounts, users } from "../../src/db/schema";
import {
  OAUTH_COOKIE,
  decodePending,
  encodePending,
  resetGoogleDiscoveryForTests,
  resolveGoogleUser,
  resolveFacebookUser,
  resolveGitHubUser,
} from "../../src/routes/oauth";

const ORIGINAL_ENV = {
  googleAutoLinkExistingEmail: env.googleAutoLinkExistingEmail,
  googleClientId: env.googleClientId,
  googleClientSecret: env.googleClientSecret,
  googleRedirectUri: env.googleRedirectUri,
  facebookAppId: env.facebookAppId,
  facebookAppSecret: env.facebookAppSecret,
  facebookRedirectUri: env.facebookRedirectUri,
  facebookApiVersion: env.facebookApiVersion,
  githubClientId: env.githubClientId,
  githubClientSecret: env.githubClientSecret,
  githubRedirectUri: env.githubRedirectUri,
  appBaseUrl: env.appBaseUrl,
  sessionSecret: env.sessionSecret,
  authCookieName: env.authCookieName,
};

const originalFetch = globalThis.fetch;

function restoreEnv() {
  env.googleAutoLinkExistingEmail = ORIGINAL_ENV.googleAutoLinkExistingEmail;
  env.googleClientId = ORIGINAL_ENV.googleClientId;
  env.googleClientSecret = ORIGINAL_ENV.googleClientSecret;
  env.googleRedirectUri = ORIGINAL_ENV.googleRedirectUri;
  env.facebookAppId = ORIGINAL_ENV.facebookAppId;
  env.facebookAppSecret = ORIGINAL_ENV.facebookAppSecret;
  env.facebookRedirectUri = ORIGINAL_ENV.facebookRedirectUri;
  env.facebookApiVersion = ORIGINAL_ENV.facebookApiVersion;
  env.githubClientId = ORIGINAL_ENV.githubClientId;
  env.githubClientSecret = ORIGINAL_ENV.githubClientSecret;
  env.githubRedirectUri = ORIGINAL_ENV.githubRedirectUri;
  env.appBaseUrl = ORIGINAL_ENV.appBaseUrl;
  env.sessionSecret = ORIGINAL_ENV.sessionSecret;
  env.authCookieName = ORIGINAL_ENV.authCookieName;
}

function setMisconfiguredOAuth() {
  env.googleClientId = "";
  env.googleClientSecret = "";
  env.facebookAppId = "";
  env.facebookAppSecret = "";
  env.githubClientId = "";
  env.githubClientSecret = "";
}

function setConfiguredFacebook() {
  env.facebookAppId = "fb-app-id";
  env.facebookAppSecret = "fb-secret";
  env.facebookRedirectUri = "http://localhost:4000/api/auth/oauth/facebook/callback";
  env.facebookApiVersion = "v20.0";
}

function setConfiguredGoogle() {
  env.googleClientId = "google-client-id";
  env.googleClientSecret = "google-secret";
  env.googleRedirectUri = "http://localhost:4000/api/auth/oauth/google/callback";
}

function setConfiguredGitHub() {
  env.githubClientId = "gh-client-id";
  env.githubClientSecret = "gh-secret";
  env.githubRedirectUri = "http://localhost:4000/api/auth/oauth/github/callback";
}

function locationHeader(response: { status: number; cookie: string | null; data: any }, headers?: Headers | null) {
  return headers?.get("location");
}

async function callRaw(path: string, cookie?: string) {
  const app = await getApp();
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const response = await app.handle(new Request(`http://localhost${path}`, { method: "GET", headers }));
  const anyHeaders = response.headers as any;
  const setCookies: string[] = typeof anyHeaders.getSetCookie === "function"
    ? anyHeaders.getSetCookie()
    : (response.headers.get("set-cookie") ? [response.headers.get("set-cookie") as string] : []);
  return {
    status: response.status,
    location: response.headers.get("location"),
    setCookie: response.headers.get("set-cookie"),
    setCookies,
    body: await response.text(),
  };
}

function cookiePair(setCookie: string | null) {
  return (setCookie ?? "").split(";")[0];
}

function allSetCookies(res: { setCookie: string | null; setCookies: string[] }) {
  return res.setCookies.length ? res.setCookies : (res.setCookie ? [res.setCookie] : []);
}

function findCookie(setCookies: string[], name: string) {
  return setCookies.find((c) => c.startsWith(`${name}=`)) ?? null;
}

function makePendingCookie(provider: "google" | "facebook" | "github", overrides: Partial<{ state: string; nonce: string; codeVerifier: string; returnTo: string; exp: number }> = {}) {
  const now = Date.now();
  const pending = {
    provider,
    state: overrides.state ?? "state-123",
    nonce: overrides.nonce ?? (provider === "google" ? "nonce-123" : ""),
    codeVerifier: overrides.codeVerifier ?? (provider === "google" ? "verifier-123" : ""),
    returnTo: overrides.returnTo ?? "/dashboard",
    exp: overrides.exp ?? now + 5 * 60 * 1000,
  };
  return `${OAUTH_COOKIE}=${encodePending(pending)}`;
}

describe("oauth start routes", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
  });
  afterEach(() => {
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
  });

  test("google start redirects to login with safe error when misconfigured", async () => {
    setMisconfiguredOAuth();
    const res = await callRaw("/api/auth/oauth/google/start?returnTo=/cases");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_not_configured");
    // No pending oauth cookie should be issued.
    expect(res.setCookie ?? "").not.toContain(`${OAUTH_COOKIE}=`);
  });

  test("facebook start redirects to login with safe error when misconfigured", async () => {
    setMisconfiguredOAuth();
    const res = await callRaw("/api/auth/oauth/facebook/start?returnTo=/cases");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_not_configured");
    expect(res.setCookie ?? "").not.toContain(`${OAUTH_COOKIE}=`);
  });


  test("facebook start sanitizes unsafe returnTo", async () => {
    setConfiguredFacebook();
    const res = await callRaw("/api/auth/oauth/facebook/start?returnTo=//evil.com");
    expect(res.status).toBe(302);
    const location = new URL(res.location!);
    expect(location.origin).toBe("https://www.facebook.com");
    const setCookie = res.setCookie ?? "";
    const m = setCookie.match(new RegExp(`${OAUTH_COOKIE}=([^;]+)`));
    expect(m?.[1]).toBeTruthy();
    // decodePending is exported; pending returnTo should fall back safely
    const pending = decodePending(decodeURIComponent(m![1]!));
    expect(pending?.returnTo).toBe("/dashboard");
  });
  test("facebook start redirects to provider and sets signed pending cookie when configured", async () => {
    setConfiguredFacebook();
    const res = await callRaw("/api/auth/oauth/facebook/start?returnTo=/cases?tab=mine");
    expect(res.status).toBe(302);
    expect(res.location).toBeTruthy();
    const location = new URL(res.location!);
    expect(location.origin).toBe("https://www.facebook.com");
    expect(location.pathname).toBe("/v20.0/dialog/oauth");
    expect(location.searchParams.get("client_id")).toBe("fb-app-id");
    expect(location.searchParams.get("redirect_uri")).toBe(env.facebookRedirectUri);
    expect(location.searchParams.get("response_type")).toBe("code");
    expect(location.searchParams.get("scope")).toBe("email,public_profile");
    const state = location.searchParams.get("state");
    expect(state).toBeTruthy();

    const setCookie = res.setCookie ?? "";
    expect(setCookie).toContain(`${OAUTH_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("path=/");

    const encoded = cookiePair(setCookie).slice(`${OAUTH_COOKIE}=`.length);
    const pending = decodePending(decodeURIComponent(encoded));
    expect(pending).not.toBeNull();
    expect(pending?.provider).toBe("facebook");
    expect(pending?.state).toBe(state as string);
    expect(pending?.returnTo).toBe("/cases?tab=mine");
    expect(pending?.nonce).toBe("");
    expect(pending?.codeVerifier).toBe("");
  });

  test("github start redirects to login with safe error when misconfigured", async () => {
    setMisconfiguredOAuth();
    const res = await callRaw("/api/auth/oauth/github/start?returnTo=/cases");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_not_configured");
    expect(res.setCookie ?? "").not.toContain(`${OAUTH_COOKIE}=`);
  });

  test("github start redirects to provider and sets signed pending cookie when configured", async () => {
    setConfiguredGitHub();
    const res = await callRaw("/api/auth/oauth/github/start?returnTo=/cases?tab=mine");
    expect(res.status).toBe(302);
    expect(res.location).toBeTruthy();
    const location = new URL(res.location!);
    expect(location.origin).toBe("https://github.com");
    expect(location.pathname).toBe("/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe("gh-client-id");
    expect(location.searchParams.get("redirect_uri")).toBe(env.githubRedirectUri);
    expect(location.searchParams.get("scope")).toBe("read:user user:email");
    const state = location.searchParams.get("state");
    expect(state).toBeTruthy();

    const setCookie = res.setCookie ?? "";
    expect(setCookie).toContain(`${OAUTH_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("path=/");

    const encoded = cookiePair(setCookie).slice(`${OAUTH_COOKIE}=`.length);
    const pending = decodePending(decodeURIComponent(encoded));
    expect(pending).not.toBeNull();
    expect(pending?.provider).toBe("github");
    expect(pending?.state).toBe(state as string);
    expect(pending?.returnTo).toBe("/cases?tab=mine");
    expect(pending?.nonce).toBe("");
    expect(pending?.codeVerifier).toBe("");
  });

  test("google start redirects to safe fallback when discovery fails (configured)", async () => {
    setConfiguredGoogle();
    globalThis.fetch = mock(async () => new Response("bad gateway", { status: 502 })) as unknown as typeof fetch;
    const res = await callRaw("/api/auth/oauth/google/start?returnTo=/cases");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_temporarily_unavailable");
    // pending cookie cleared on failure
    const setCookie = (res.setCookie ?? "").toLowerCase();
    expect(setCookie).toContain(`${OAUTH_COOKIE.toLowerCase()}=`);
    expect(setCookie).toContain("max-age=0");
  });
});

describe("oauth callback state/cookie handling", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
    setMisconfiguredOAuth();
  });
  afterEach(() => {
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
  });

  test("google callback without pending cookie redirects to safe error and clears cookie", async () => {
    const res = await callRaw("/api/auth/oauth/google/callback?code=abc&state=state-123");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("facebook callback without pending cookie redirects to safe error and clears cookie", async () => {
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=abc&state=state-123");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("google callback rejects provider-mismatched pending cookie", async () => {
    const cookie = makePendingCookie("facebook", { state: "state-123" });
    const res = await callRaw("/api/auth/oauth/google/callback?code=abc&state=state-123", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("facebook callback rejects provider-mismatched pending cookie", async () => {
    const cookie = makePendingCookie("google", { state: "state-123" });
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=abc&state=state-123", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("google callback rejects expired pending cookie", async () => {
    const cookie = makePendingCookie("google", { state: "state-123", exp: Date.now() - 1000 });
    const res = await callRaw("/api/auth/oauth/google/callback?code=abc&state=state-123", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("facebook callback rejects bad signature pending cookie", async () => {
    const good = makePendingCookie("facebook", { state: "state-123" });
    const tampered = good.replace(/.$/, (c) => (c === "a" ? "b" : "a"));
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=abc&state=state-123", tampered);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("facebook callback rejects state mismatch and clears pending cookie", async () => {
    setConfiguredFacebook();
    const cookie = makePendingCookie("facebook", { state: "expected-state" });
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=abc&state=wrong-state", cookie);
    expect(res.status).toBe(302);
    // state mismatch is surfaced as a safe stable error code (no raw provider/internal leak)
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("google callback maps access_denied to cancelled message", async () => {
    const cookie = makePendingCookie("google", { state: "state-123" });
    const res = await callRaw(
      "/api/auth/oauth/google/callback?error=access_denied&state=state-123",
      cookie,
    );
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_cancelled");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("facebook callback maps access_denied to cancelled message", async () => {
    setConfiguredFacebook();
    const cookie = makePendingCookie("facebook", { state: "state-123" });
    const res = await callRaw(
      "/api/auth/oauth/facebook/callback?error=access_denied&state=state-123",
      cookie,
    );
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_cancelled");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("github callback without pending cookie redirects to safe error and clears cookie", async () => {
    const res = await callRaw("/api/auth/oauth/github/callback?code=abc&state=state-123");
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("github callback rejects provider-mismatched pending cookie", async () => {
    const cookie = makePendingCookie("facebook", { state: "state-123" });
    const res = await callRaw("/api/auth/oauth/github/callback?code=abc&state=state-123", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("github callback rejects state mismatch and clears pending cookie", async () => {
    setConfiguredGitHub();
    const cookie = makePendingCookie("github", { state: "expected-state" });
    const res = await callRaw("/api/auth/oauth/github/callback?code=abc&state=wrong-state", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_state_invalid");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });

  test("github callback maps access_denied to cancelled message", async () => {
    setConfiguredGitHub();
    const cookie = makePendingCookie("github", { state: "state-123" });
    const res = await callRaw(
      "/api/auth/oauth/github/callback?error=access_denied&state=state-123",
      cookie,
    );
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_cancelled");
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");
  });
});

describe("facebook callback (mocked provider)", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
    setConfiguredFacebook();
  });
  afterEach(() => {
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
  });

  function mockFacebookFetch(profile: { id?: string | number; name?: string; email?: string | null }, tokenOk = true) {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/oauth/access_token")) {
        if (!tokenOk) {
          return new Response(JSON.stringify({ error: { message: "bad code" } }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ access_token: "fb-access-token" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/me?") || url.endsWith("/me")) {
        // ensure token is sent via Authorization header, not query string
        const auth = new Headers(init?.headers).get("authorization");
        if (auth !== "Bearer fb-access-token") {
          return new Response(JSON.stringify({ error: { message: "unauthorized" } }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify(profile), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    return calls;
  }

  test("missing email redirects to safe error and does not create/link account", async () => {
    mockFacebookFetch({ id: "fb-1", name: "No Email User", email: null });
    const cookie = makePendingCookie("facebook", { state: "s1" });
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=code-1&state=s1", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe(
      "http://localhost:3000/login?error=oauth_email_missing",
    );
    expect((res.setCookie ?? "").toLowerCase()).toContain("max-age=0");

    const links = await testDb.select().from(oauthAccounts);
    expect(links.length).toBe(0);
    // no new user created (only seeded users exist)
    const userRows = await testDb.select().from(users).where(eq(users.email, "No Email User"));
    expect(userRows.length).toBe(0);
  });

  test("email conflict does not auto-link existing local account", async () => {
    await testDb.insert(users).values({
      name: "Existing Local",
      email: "person@example.com",
      passwordHash: "hash",
      role: "volunteer",
    });
    mockFacebookFetch({ id: "fb-2", name: "Person", email: "person@example.com" });
    const cookie = makePendingCookie("facebook", { state: "s2" });
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=code-2&state=s2", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe(
      "http://localhost:3000/login?error=oauth_facebook_email_conflict",
    );

    const links = await testDb.select().from(oauthAccounts);
    expect(links.length).toBe(0);
  });

  test("successful facebook callback creates user, links account, sets session, and redirects", async () => {
    mockFacebookFetch({ id: "fb-3", name: "FB New User", email: "fbnew@example.com" });
    const cookie = makePendingCookie("facebook", { state: "s3", returnTo: "/dashboard" });
    const res = await callRaw("/api/auth/oauth/facebook/callback?code=code-3&state=s3", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/dashboard");

    const cookies = allSetCookies(res);
    const session = findCookie(cookies, "campbridge_session");
    expect(session).toBeTruthy();
    expect(session).not.toBe("campbridge_session=;");
    const pendingCleared = findCookie(cookies, OAUTH_COOKIE);
    // pending cookie is cleared (max-age=0) or absent; session is present
    if (pendingCleared) {
      expect(pendingCleared.toLowerCase()).toContain("max-age=0");
    }

    const [created] = await testDb.select().from(users).where(eq(users.email, "fbnew@example.com")).limit(1);
    expect(created).toBeTruthy();
    expect(created.role).toBe("volunteer");
    expect(created.passwordHash).toBeNull();
    expect(created.mustResetPassword).toBe(false);

    const [link] = await testDb
      .select()
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerAccountId, "fb-3"))
      .limit(1);
    expect(link).toBeTruthy();
    expect(link.provider).toBe("facebook");
    expect(link.userId).toBe(created.id);
    expect(link.providerEmail).toBe("fbnew@example.com");
    expect(link.providerEmailVerified).toBe(false);

    // Session cookie should authenticate /me
    const sessionCookie = cookiePair(session);
    const me = await call("GET", "/api/auth/me", undefined, sessionCookie);
    expect(me.status).toBe(200);
    expect(me.data.user?.email).toBe("fbnew@example.com");
  });
});

describe("github callback (mocked provider)", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
    setConfiguredGitHub();
  });
  afterEach(() => {
    restoreEnv();
    resetGoogleDiscoveryForTests();
    globalThis.fetch = originalFetch;
  });

  function mockGitHubFetch(opts: {
    profile?: { id?: number | string; login?: string; name?: string | null; email?: string | null };
    emails?: Array<{ email: string; primary?: boolean; verified?: boolean }>;
    tokenOk?: boolean;
    tokenError?: { error: string; error_description?: string };
  }) {
    const calls: Array<{ url: string; init?: RequestInit; body?: string }> = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : (init?.body instanceof URLSearchParams ? init.body.toString() : undefined);
      calls.push({ url, init, body });

      if (url === "https://github.com/login/oauth/access_token") {
        if (opts.tokenError) {
          return new Response(JSON.stringify(opts.tokenError), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (opts.tokenOk === false) {
          return new Response(JSON.stringify({ error: "bad_verification_code" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ access_token: "gh-access-token", token_type: "bearer" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "https://api.github.com/user") {
        const auth = new Headers(init?.headers).get("authorization");
        const ua = new Headers(init?.headers).get("user-agent");
        if (auth !== "Bearer gh-access-token" || ua !== "CampBridge") {
          return new Response(JSON.stringify({ message: "unauthorized" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }
        const profile = opts.profile ?? { id: 101, login: "octo", name: "Octo", email: null };
        return new Response(JSON.stringify(profile), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "https://api.github.com/user/emails") {
        const auth = new Headers(init?.headers).get("authorization");
        const ua = new Headers(init?.headers).get("user-agent");
        if (auth !== "Bearer gh-access-token" || ua !== "CampBridge") {
          return new Response(JSON.stringify({ message: "unauthorized" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify(opts.emails ?? []), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    return calls;
  }

  test("token exchange asserts URL/body and success creates user+link+session+redirect", async () => {
    const calls = mockGitHubFetch({
      profile: { id: 101, login: "octo", name: "Octo Cat", email: null },
      emails: [
        { email: "secondary@example.com", primary: false, verified: true },
        { email: "primary@example.com", primary: true, verified: true },
      ],
    });
    const cookie = makePendingCookie("github", { state: "s-gh-1", returnTo: "/dashboard" });
    const res = await callRaw("/api/auth/oauth/github/callback?code=code-gh-1&state=s-gh-1", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/dashboard");

    const tokenCall = calls.find((c) => c.url === "https://github.com/login/oauth/access_token");
    expect(tokenCall).toBeTruthy();
    expect(tokenCall?.init?.method).toBe("POST");
    const tokenHeaders = new Headers(tokenCall?.init?.headers);
    expect(tokenHeaders.get("accept")).toBe("application/json");
    expect(tokenHeaders.get("content-type")).toBe("application/x-www-form-urlencoded");
    const body = new URLSearchParams(tokenCall?.body ?? "");
    expect(body.get("code")).toBe("code-gh-1");
    expect(body.get("client_id")).toBe("gh-client-id");
    expect(body.get("client_secret")).toBe("gh-secret");
    expect(body.get("redirect_uri")).toBe("http://localhost:4000/api/auth/oauth/github/callback");

    const cookies = allSetCookies(res);
    const session = findCookie(cookies, "campbridge_session");
    expect(session).toBeTruthy();

    const [created] = await testDb.select().from(users).where(eq(users.email, "primary@example.com")).limit(1);
    expect(created).toBeTruthy();
    expect(created.role).toBe("volunteer");
    expect(created.passwordHash).toBeNull();

    const [link] = await testDb.select().from(oauthAccounts).where(eq(oauthAccounts.providerAccountId, "101")).limit(1);
    expect(link).toBeTruthy();
    expect(link.provider).toBe("github");
    expect(link.userId).toBe(created.id);
    expect(link.providerEmail).toBe("primary@example.com");
    expect(link.providerEmailVerified).toBe(true);

    const me = await call("GET", "/api/auth/me", undefined, cookiePair(session!));
    expect(me.status).toBe(200);
    expect(me.data.user?.email).toBe("primary@example.com");
  });

  test("token endpoint 200-with-error redirects to oauth_failed and creates no user", async () => {
    mockGitHubFetch({
      tokenError: { error: "bad_verification_code", error_description: "bad" },
    });
    const cookie = makePendingCookie("github", { state: "s-gh-badtoken" });
    const res = await callRaw("/api/auth/oauth/github/callback?code=bad&state=s-gh-badtoken", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_failed");
    const links = await testDb.select().from(oauthAccounts);
    expect(links.length).toBe(0);
  });

  test("no verified email (profile null, emails unverified) redirects to oauth_email_missing and does not create account", async () => {
    mockGitHubFetch({
      profile: { id: 202, login: "noverified", name: "No Verified", email: null },
      emails: [
        { email: "a@example.com", primary: true, verified: false },
        { email: "b@example.com", primary: false, verified: false },
      ],
    });
    const cookie = makePendingCookie("github", { state: "s-gh-unverified" });
    const res = await callRaw("/api/auth/oauth/github/callback?code=code-gh-unverified&state=s-gh-unverified", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toContain("error=oauth_email_missing");
    const links = await testDb.select().from(oauthAccounts);
    expect(links.length).toBe(0);
    const created = await testDb.select().from(users).where(eq(users.email, "a@example.com"));
    expect(created.length).toBe(0);
  });

  test("verified email conflict with existing local user redirects to oauth_github_email_conflict and does not link", async () => {
    await testDb.insert(users).values({
      name: "Existing Local",
      email: "person@example.com",
      passwordHash: "hash",
      role: "volunteer",
    });
    mockGitHubFetch({
      profile: { id: 303, login: "conflict", name: "Conflict", email: "person@example.com" },
      emails: [{ email: "person@example.com", primary: true, verified: true }],
    });
    const cookie = makePendingCookie("github", { state: "s-gh-conflict" });
    const res = await callRaw("/api/auth/oauth/github/callback?code=code-gh-conflict&state=s-gh-conflict", cookie);
    expect(res.status).toBe(302);
    expect(res.location).toBe("http://localhost:3000/login?error=oauth_github_email_conflict");
    const links = await testDb.select().from(oauthAccounts);
    expect(links.length).toBe(0);
  });
});

describe("resolveGoogleUser (direct, no network)", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
  });
  afterEach(() => {
    restoreEnv();
  });

  test("creates a new volunteer user for verified google email", async () => {
    const result = await resolveGoogleUser({
      sub: "google-sub-1",
      email: "NewUser@Example.com",
      email_verified: true,
      name: "New User",
    });
    expect(result.created).toBe(true);
    expect(result.linked).toBe(false);
    expect(result.user.email).toBe("newuser@example.com");
    expect(result.user.role).toBe("volunteer");
    expect(result.user.mustResetPassword).toBe(false);

    const [dbUser] = await testDb.select().from(users).where(eq(users.id, result.user.id)).limit(1);
    expect(dbUser.passwordHash).toBeNull();
    expect(dbUser.isDisabled).toBe(false);

    const [link] = await testDb
      .select()
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerAccountId, "google-sub-1"))
      .limit(1);
    expect(link.provider).toBe("google");
    expect(link.userId).toBe(result.user.id);
    expect(link.providerEmail).toBe("newuser@example.com");
    expect(link.providerEmailVerified).toBe(true);
  });

  test("does not auto-link google identity to an existing password account by email by default", async () => {
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Local", email: "nolink@example.com", passwordHash: "hash", role: "volunteer" })
      .returning();

    await expect(
      resolveGoogleUser({
        sub: "google-sub-nolink",
        email: "nolink@example.com",
        email_verified: true,
        name: "Local Google",
      }),
    ).rejects.toThrow("OAUTH_LINK_CONFLICT");

    const links = await testDb.select().from(oauthAccounts).where(eq(oauthAccounts.userId, existing.id));
    expect(links.length).toBe(0);
  });

  test("links verified google account to existing local user by email when auto-link is enabled (no auto-link without verification)", async () => {
    env.googleAutoLinkExistingEmail = true;
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Local", email: "local@example.com", passwordHash: "hash", role: "volunteer" })
      .returning();

    const result = await resolveGoogleUser({
      sub: "google-sub-2",
      email: "local@example.com",
      email_verified: true,
      name: "Local Google",
    });
    expect(result.created).toBe(false);
    expect(result.linked).toBe(false); // new link created, not an existing link login
    expect(result.user.id).toBe(existing.id);

    const links = await testDb.select().from(oauthAccounts).where(eq(oauthAccounts.userId, existing.id));
    expect(links.length).toBe(1);
    expect(links[0].provider).toBe("google");
    expect(links[0].providerAccountId).toBe("google-sub-2");
  });

  test("rejects unverified google email when no existing link", async () => {
    await expect(
      resolveGoogleUser({
        sub: "google-sub-unverified",
        email: "unverified@example.com",
        email_verified: false,
        name: "Nope",
      }),
    ).rejects.toThrow("OAUTH_EMAIL_NOT_VERIFIED");

    const rows = await testDb.select().from(users).where(eq(sql`lower(${users.email})`, "unverified@example.com"));
    expect(rows.length).toBe(0);
  });

  test("existing linked google account logs in even if email is missing/unverified", async () => {
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Linked", email: "linked@example.com", passwordHash: null, role: "volunteer" })
      .returning();
    await testDb.insert(oauthAccounts).values({
      userId: existing.id,
      provider: "google",
      providerAccountId: "google-sub-linked",
      providerEmail: "linked@example.com",
      providerEmailVerified: true,
    });

    const result = await resolveGoogleUser({
      sub: "google-sub-linked",
      // no email / not verified on this callback
      email_verified: false,
    });
    expect(result.linked).toBe(true);
    expect(result.created).toBe(false);
    expect(result.user.id).toBe(existing.id);
  });

  test("rejects linking when user already has a different google account linked", async () => {
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Local2", email: "local2@example.com", passwordHash: "hash", role: "volunteer" })
      .returning();
    await testDb.insert(oauthAccounts).values({
      userId: existing.id,
      provider: "google",
      providerAccountId: "google-sub-old",
      providerEmail: "local2@example.com",
      providerEmailVerified: true,
    });

    await expect(
      resolveGoogleUser({
        sub: "google-sub-different",
        email: "local2@example.com",
        email_verified: true,
        name: "Local2",
      }),
    ).rejects.toThrow("OAUTH_LINK_CONFLICT");
  });

  test("disabled linked account is rejected", async () => {
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Disabled", email: "disabled@example.com", passwordHash: null, role: "volunteer", isDisabled: true })
      .returning();
    await testDb.insert(oauthAccounts).values({
      userId: existing.id,
      provider: "google",
      providerAccountId: "google-sub-disabled",
      providerEmail: "disabled@example.com",
      providerEmailVerified: true,
    });

    await expect(
      resolveGoogleUser({ sub: "google-sub-disabled", email: "disabled@example.com", email_verified: true }),
    ).rejects.toThrow("Account is disabled");
  });
});

describe("resolveFacebookUser (direct, no network)", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
  });
  afterEach(() => {
    restoreEnv();
  });

  test("creates new user when facebook email is unused", async () => {
    const result = await resolveFacebookUser({ id: "fb-new", email: "fb@example.com", name: "FB Person" });
    expect(result.created).toBe(true);
    expect(result.user.email).toBe("fb@example.com");
  });

  test("rejects facebook login when no usable email and no existing link", async () => {
    await expect(resolveFacebookUser({ id: "fb-noemail", email: null, name: "No Email" })).rejects.toThrow(
      "OAUTH_FACEBOOK_EMAIL_REQUIRED",
    );
  });

  test("rejects facebook login on email conflict (no auto-link)", async () => {
    await testDb.insert(users).values({
      name: "Local",
      email: "taken@example.com",
      passwordHash: "hash",
      role: "volunteer",
    });
    await expect(
      resolveFacebookUser({ id: "fb-conflict", email: "taken@example.com", name: "FB" }),
    ).rejects.toThrow("OAUTH_FACEBOOK_EMAIL_CONFLICT");
  });
});

describe("resolveGitHubUser (direct, no network)", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
  });
  afterEach(() => {
    restoreEnv();
  });

  test("creates a new user for verified github email", async () => {
    const result = await resolveGitHubUser({
      id: "gh-new-1",
      email: "Octo@Example.com",
      emailVerified: true,
      name: "Octo",
      login: "octocat",
    });
    expect(result.created).toBe(true);
    expect(result.linked).toBe(false);
    expect(result.user.email).toBe("octo@example.com");
    expect(result.user.role).toBe("volunteer");
    expect(result.user.mustResetPassword).toBe(false);

    const [link] = await testDb
      .select()
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerAccountId, "gh-new-1"))
      .limit(1);
    expect(link).toBeTruthy();
    expect(link.provider).toBe("github");
    expect(link.providerEmail).toBe("octo@example.com");
    expect(link.providerEmailVerified).toBe(true);
  });

  test("linked github account logs in even if email missing", async () => {
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Linked GH", email: "linked-gh@example.com", passwordHash: null, role: "volunteer" })
      .returning();
    await testDb.insert(oauthAccounts).values({
      userId: existing.id,
      provider: "github",
      providerAccountId: "gh-linked-1",
      providerEmail: "linked-gh@example.com",
      providerEmailVerified: true,
    });

    const result = await resolveGitHubUser({
      id: "gh-linked-1",
      email: null,
      emailVerified: false,
      name: null,
      login: "linked-gh",
    });
    expect(result.linked).toBe(true);
    expect(result.created).toBe(false);
    expect(result.user.id).toBe(existing.id);
  });

  test("disabled linked github account is rejected", async () => {
    const [existing] = await testDb
      .insert(users)
      .values({ name: "Disabled GH", email: "disabled-gh@example.com", passwordHash: null, role: "volunteer", isDisabled: true })
      .returning();
    await testDb.insert(oauthAccounts).values({
      userId: existing.id,
      provider: "github",
      providerAccountId: "gh-disabled-1",
      providerEmail: "disabled-gh@example.com",
      providerEmailVerified: true,
    });

    await expect(
      resolveGitHubUser({
        id: "gh-disabled-1",
        email: "disabled-gh@example.com",
        emailVerified: true,
        name: "Disabled",
        login: "disabled-gh",
      }),
    ).rejects.toThrow("Account is disabled");
  });

  test("unverified new github email is rejected", async () => {
    await expect(
      resolveGitHubUser({
        id: "gh-unverified-1",
        email: "unverified-gh@example.com",
        emailVerified: false,
        name: "Nope",
        login: "nope",
      }),
    ).rejects.toThrow("OAUTH_EMAIL_NOT_VERIFIED");

    const rows = await testDb.select().from(users).where(eq(sql`lower(${users.email})`, "unverified-gh@example.com"));
    expect(rows.length).toBe(0);
  });
});
