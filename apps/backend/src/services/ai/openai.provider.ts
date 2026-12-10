import { z } from "zod";
import { followUpPrompt, intakeAudioPrompt, intakePrompt, triagePrompt, anonymizeCleanupPrompt } from "./prompts";
import { NEXT_CONTACT_BY_CATEGORY, type TriageResult } from "./fallback.provider";
import { env } from "../../env";

type RemoteConfig = {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
};

function remoteConfig(): RemoteConfig {
  return {
    enabled: env.aiProvider !== "fallback" && Boolean(env.aiBaseUrl && env.aiApiKey && env.aiModel),
    baseUrl: env.aiBaseUrl,
    apiKey: env.aiApiKey,
    model: env.aiModel,
    timeoutMs: env.aiTimeoutMs,
  };
}

export function hasRemoteConfig(): boolean {
  return remoteConfig().enabled;
}

/**
 * Maps provider-layer errors to stable service codes, preserving the
 * distinctions callers act on (config, auth, rate limit, timeout,
 * network, upstream, malformed output). Unknown errors are rethrown
 * untouched so real defects surface as 500s instead of being mislabeled.
 */
export function classifyRemoteError(error: unknown): Error {
  const message = error instanceof Error ? error.message : "";
  if (message === "AI_NOT_CONFIGURED") return error as Error;
  if (message === "AI_HTTP_429") return new Error("AI_RATE_LIMITED");
  if (message === "AI_HTTP_401" || message === "AI_HTTP_403") return new Error("AI_PROVIDER_AUTH_FAILED");
  if (message === "AI_TIMEOUT") return new Error("AI_TIMEOUT");
  if (message === "AI_NETWORK_ERROR") return new Error("AI_NETWORK_ERROR");
  if (message === "AI_BAD_JSON" || message === "AI_EMPTY_RESPONSE" || message === "AI_BAD_RESPONSE" || message === "AI_RESPONSE_TOO_LARGE") {
    return new Error("AI_BAD_RESPONSE");
  }
  if (message.startsWith("AI_HTTP_")) return new Error("AI_UPSTREAM_ERROR");
  return error instanceof Error ? error : new Error(String(error));
}

type AudioPart = { type: "input_audio"; input_audio: { data: string; format: "wav" | "mp3" | "webm" | "ogg" | "mp4" | "m4a" } };
type TextPart = { type: "text"; text: string };

async function chat(content: string | Array<TextPart | AudioPart>): Promise<string> {
  const config = remoteConfig();
  if (!config.enabled) throw new Error("AI_NOT_CONFIGURED");
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        stream: false,
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    // Classify transport failures here so callers never have to guess
    // whether a raw TypeError means "network" or a programming bug.
    const name = error instanceof Error ? error.name : "";
    const message = error instanceof Error ? error.message : "";
    if (name === "TimeoutError" || name === "AbortError" || message.toLowerCase().includes("timeout")) {
      throw new Error("AI_TIMEOUT");
    }
    if (error instanceof TypeError) throw new Error("AI_NETWORK_ERROR");
    throw error;
  }
  if (!res.ok) throw new Error(`AI_HTTP_${res.status}`);
  const data = (await res.json().catch(() => {
    throw new Error("AI_BAD_RESPONSE");
  })) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> | null } }>;
  };
  const raw = data.choices?.[0]?.message?.content;
  const text =
    typeof raw === "string"
      ? raw.trim()
      : Array.isArray(raw)
        ? raw.map((part) => part?.text ?? "").join("").trim()
        : "";
  if (!text) throw new Error("AI_EMPTY_RESPONSE");
  return text;
}

export function parseJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("AI_BAD_JSON");
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch (cause) {
    throw new Error("AI_BAD_JSON", { cause });
  }
}

// Model output is untrusted: validate shape and bound sizes before use.
// Empty required text is a contract failure, not a silent default.
export const MAX_SUMMARY_CHARS = 2000;
export const MAX_TRANSCRIPT_CHARS = 10000;
export const MAX_CLEANUP_CHARS = 10000;
export const MAX_FOLLOW_UP_CHARS = 2000;

const intakeOutputSchema = z.object({
  englishSummary: z.string().trim().min(1).max(MAX_SUMMARY_CHARS),
  category: z.string().trim().max(50).optional(),
  urgency: z.string().trim().max(20).optional(),
});

const audioIntakeOutputSchema = z.object({
  transcript: z.string().trim().min(1).max(MAX_TRANSCRIPT_CHARS),
  englishSummary: z.string().trim().min(1).max(MAX_SUMMARY_CHARS),
  category: z.string().trim().max(50).optional(),
  urgency: z.string().trim().max(20).optional(),
});

const triageOutputSchema = z.object({
  category: z.string().trim().max(50).optional(),
  urgency: z.string().trim().max(20).optional(),
});

function parseModelOutput<T>(schema: z.ZodType<T>, parsed: Record<string, unknown>): T {
  const result = schema.safeParse(parsed);
  if (!result.success) throw new Error("AI_BAD_RESPONSE", { cause: result.error });
  return result.data;
}

const CATEGORIES = ["shelter", "protection", "food", "wash", "health", "other"] as const;
const URGENCIES = ["low", "medium", "high", "critical"] as const;

function asCategory(value: unknown): TriageResult["category"] {
  const normalized = String(value).trim().toLowerCase();
  return (CATEGORIES as readonly string[]).includes(normalized) ? (normalized as TriageResult["category"]) : "other";
}

function asUrgency(value: unknown): TriageResult["urgency"] {
  const normalized = String(value).trim().toLowerCase();
  return (URGENCIES as readonly string[]).includes(normalized) ? (normalized as TriageResult["urgency"]) : "medium";
}

export function audioFormat(mimeType: string): "wav" | "mp3" | "webm" | "ogg" | "mp4" | "m4a" | null {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("wav")) return "wav";
  if (normalized.includes("mpeg") || normalized.includes("mp3")) return "mp3";
  if (normalized.includes("webm")) return "webm";
  if (normalized.includes("ogg")) return "ogg";
  if (normalized.includes("mp4") || normalized.includes("m4a")) return "mp4";
  return null;
}

export async function intakeWithRemote(banglaText: string) {
  const raw = await chat(intakePrompt(banglaText));
  const parsed = parseModelOutput(intakeOutputSchema, parseJsonObject(raw));
  const category = asCategory(parsed.category);
  return {
    englishSummary: parsed.englishSummary,
    category,
    urgency: asUrgency(parsed.urgency),
    nextContact: NEXT_CONTACT_BY_CATEGORY[category],
  };
}

export async function intakeAudioWithRemote(audioBase64: string, mimeType: string) {
  const format = audioFormat(mimeType);
  if (!format) throw new Error("AUDIO_FORMAT_UNSUPPORTED");
  const raw = await chat([
    { type: "text", text: intakeAudioPrompt },
    { type: "input_audio", input_audio: { data: audioBase64, format } },
  ]);
  const parsed = parseModelOutput(audioIntakeOutputSchema, parseJsonObject(raw));
  const category = asCategory(parsed.category);
  return {
    transcript: parsed.transcript,
    englishSummary: parsed.englishSummary,
    category,
    urgency: asUrgency(parsed.urgency),
    nextContact: NEXT_CONTACT_BY_CATEGORY[category],
  };
}

export async function triageWithRemote(text: string): Promise<TriageResult> {
  const raw = await chat(triagePrompt(text));
  const parsed = parseModelOutput(triageOutputSchema, parseJsonObject(raw));
  const category = asCategory(parsed.category);
  return { category, urgency: asUrgency(parsed.urgency), nextContact: NEXT_CONTACT_BY_CATEGORY[category] };
}

export async function anonymizeCleanupWithRemote(redactedText: string): Promise<string> {
  const cleaned = (await chat(anonymizeCleanupPrompt(redactedText))).trim();
  if (cleaned.length > MAX_CLEANUP_CHARS) throw new Error("AI_RESPONSE_TOO_LARGE");
  return cleaned;
}

export async function followUpWithRemote(summary: string): Promise<string> {
  const suggestion = (await chat(followUpPrompt(summary))).trim();
  if (!suggestion) throw new Error("AI_EMPTY_RESPONSE");
  if (suggestion.length > MAX_FOLLOW_UP_CHARS) throw new Error("AI_RESPONSE_TOO_LARGE");
  return suggestion;
}
