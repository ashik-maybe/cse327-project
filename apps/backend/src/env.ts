export type AiProviderMode = "auto" | "remote" | "fallback";

function aiProviderMode(): AiProviderMode {
  const value = (process.env.AI_PROVIDER ?? "auto").trim().toLowerCase();
  return value === "remote" || value === "fallback" ? value : "auto";
}

function aiTimeoutMs(): number {
  const value = Number(process.env.AI_TIMEOUT_MS ?? 10000);
  return Number.isFinite(value) && value >= 1000 && value <= 120000 ? value : 10000;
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

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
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
};
