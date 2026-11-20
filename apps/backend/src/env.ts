export type AiProviderMode = "auto" | "remote" | "fallback";

function aiProviderMode(): AiProviderMode {
  const value = (process.env.AI_PROVIDER ?? "auto").trim().toLowerCase();
  return value === "remote" || value === "fallback" ? value : "auto";
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  databaseUrl: process.env.DATABASE_URL ?? "postgres://campbridge:campbridge@localhost:5432/campbridge",
  sessionSecret: process.env.SESSION_SECRET ?? "campbridge-development-secret",
  authCookieName: process.env.AUTH_COOKIE_NAME ?? "campbridge_session",
  aiProvider: aiProviderMode(),
  aiBaseUrl: (process.env.AI_BASE_URL ?? "").trim().replace(/\/+$/, ""),
  aiApiKey: (process.env.AI_API_KEY ?? process.env.GEMINI_API_KEY ?? "").trim(),
  aiModel: (process.env.AI_MODEL ?? process.env.GEMINI_MODEL ?? "").trim(),
  aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 10000),
};
