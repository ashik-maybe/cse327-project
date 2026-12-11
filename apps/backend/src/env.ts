export type AiProviderMode = "auto" | "remote" | "fallback";

function aiProviderMode(): AiProviderMode {
  const value = (process.env.AI_PROVIDER ?? "auto").trim().toLowerCase();
  if (value === "" || value === "auto") return "auto";
  if (value === "remote" || value === "fallback") return value;
  // A typo must not silently change AI behavior.
  throw new Error(`Unknown AI_PROVIDER "${value}" (expected auto, remote, or fallback)`);
}

function parseAiTimeoutMs(raw: string | undefined, defaultMs: number): number {
  const value = Number(raw ?? defaultMs);
  return Number.isFinite(value) && value >= 1000 && value <= 120000 ? value : defaultMs;
}

function aiTimeoutMs(): number {
  return parseAiTimeoutMs(process.env.AI_TIMEOUT_MS, 10000);
}

function aiLocalTimeoutMs(): number {
  return parseAiTimeoutMs(process.env.AI_LOCAL_TIMEOUT_MS, 120000);
}

function sessionTtlMs(): number {
  const hours = Number(process.env.SESSION_TTL_HOURS ?? 168);
  const valid = Number.isFinite(hours) && hours >= 1 && hours <= 720 ? hours : 168;
  return valid * 60 * 60 * 1000;
}

const geminiApiKey = (process.env.GEMINI_API_KEY ?? "").trim();
// Gemini's OpenAI-compatible endpoint keeps legacy GEMINI_API_KEY deployments
// working without requiring a second base-URL variable.
const defaultBaseUrl = geminiApiKey
  ? "https://generativelanguage.googleapis.com/v1beta/openai"
  : "";

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, "");
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  appBaseUrl: trimTrailingSlash((process.env.APP_BASE_URL ?? "http://localhost:3000").trim()),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://campbridge:campbridge@localhost:5432/campbridge",
  sessionSecret: process.env.SESSION_SECRET ?? "campbridge-development-secret",
  authCookieName: process.env.AUTH_COOKIE_NAME ?? "campbridge_session",
  sessionTtlMs: sessionTtlMs(),
  trustProxy: (process.env.TRUST_PROXY ?? "false").toLowerCase() === "true",
  aiProvider: aiProviderMode(),
  aiBaseUrl: (process.env.AI_BASE_URL ?? defaultBaseUrl).trim().replace(/\/+$/, ""),
  aiApiKey: (process.env.AI_API_KEY ?? geminiApiKey).trim(),
  aiModel: (process.env.AI_MODEL ?? process.env.GEMINI_MODEL ?? "").trim(),
  aiTimeoutMs: aiTimeoutMs(),
  aiLocalBaseUrl: trimTrailingSlash((process.env.AI_LOCAL_BASE_URL ?? "").trim()),
  aiLocalApiKey: (process.env.AI_LOCAL_API_KEY ?? "").trim(),
  aiLocalModel: (process.env.AI_LOCAL_MODEL ?? "").trim(),
  aiLocalTimeoutMs: aiLocalTimeoutMs(),
  // Local whisper.cpp server base URL (e.g. http://127.0.0.1:8081). When unset,
  // audio intake keeps its existing behavior (remote audio chat or AUDIO_REQUIRES_AI).
  whisperBaseUrl: (process.env.WHISPER_BASE_URL ?? "").trim().replace(/\/+$/, ""),
  // Auto-linking a Google identity to a pre-existing password account by
  // verified email is an account-takeover risk if the email is compromised;
  // it is therefore opt-in (default off). See README "OAuth".
  googleAutoLinkExistingEmail:
    (process.env.GOOGLE_AUTO_LINK_EXISTING_EMAIL ?? "false").trim().toLowerCase() === "true",
  googleClientId: (process.env.GOOGLE_CLIENT_ID ?? "").trim(),
  googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET ?? "").trim(),
  googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:4000/api/auth/oauth/google/callback").trim(),
  facebookAppId: (process.env.FACEBOOK_APP_ID ?? "").trim(),
  facebookAppSecret: (process.env.FACEBOOK_APP_SECRET ?? "").trim(),
  facebookRedirectUri: (process.env.FACEBOOK_REDIRECT_URI ?? "http://localhost:4000/api/auth/oauth/facebook/callback").trim(),
  facebookApiVersion: (process.env.FACEBOOK_API_VERSION ?? "v20.0").trim() || "v20.0",
  githubClientId: (process.env.GITHUB_CLIENT_ID ?? "").trim(),
  githubClientSecret: (process.env.GITHUB_CLIENT_SECRET ?? "").trim(),
  githubRedirectUri: (process.env.GITHUB_REDIRECT_URI ?? "http://localhost:4000/api/auth/oauth/github/callback").trim(),
};

if (env.trustProxy) {
  console.warn(
    "[campbridge] TRUST_PROXY=true: X-Forwarded-For will be trusted for rate-limit keys. Enable this only behind a trusted reverse proxy; a directly exposed API can be spoofed."
  );
}

const INSECURE_SECRETS = new Set([
  "campbridge-development-secret",
  "change_this_in_production",
  "change_this",
  "secret",
]);

/** Field names (never values) missing from the remote AI configuration. */
export function missingAiConfigFields(): string[] {
  const cloudMissing: string[] = [];
  if (!env.aiBaseUrl) cloudMissing.push("AI_BASE_URL");
  if (!env.aiApiKey) cloudMissing.push("AI_API_KEY");
  if (!env.aiModel) cloudMissing.push("AI_MODEL");
  if (cloudMissing.length === 0) return [];

  const localComplete = Boolean(env.aiLocalBaseUrl && env.aiLocalModel);
  if (localComplete) return [];

  return cloudMissing;
}

/** Fail fast when AI_PROVIDER=remote was requested but not fully configured. */
export function assertAiConfig(): void {
  if (env.aiProvider !== "remote") return;
  const missing = missingAiConfigFields();
  if (missing.length) {
    throw new Error(
      `AI_PROVIDER=remote but AI config is incomplete (missing: ${missing.join(", ")}; or configure a local tier with AI_LOCAL_BASE_URL + AI_LOCAL_MODEL)`,
    );
  }
}

/** Fail closed when a production deployment keeps the known demo defaults. */
export function assertProductionSecrets(): void {
  if (env.nodeEnv !== "production") return;

  if (
    !process.env.SESSION_SECRET ||
    INSECURE_SECRETS.has(env.sessionSecret) ||
    env.sessionSecret.length < 32
  ) {
    throw new Error("SESSION_SECRET must be a non-default value of at least 32 characters in production");
  }

  let hostname = "localhost";
  try {
    hostname = new URL(env.databaseUrl).hostname;
  } catch {
    // An invalid URL will fail when the DB client connects; ignore here.
  }
  const isLocal = ["localhost", "127.0.0.1", "::1", "db"].includes(hostname);
  const usesDemoPassword =
    env.databaseUrl.includes(":campbridge@") ||
    process.env.POSTGRES_PASSWORD === "campbridge";
  if (!isLocal && usesDemoPassword) {
    throw new Error("DATABASE_URL must not use the demo database password in production");
  }
}
