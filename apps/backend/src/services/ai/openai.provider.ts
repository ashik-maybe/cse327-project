import { z } from "zod";
import { followUpPrompt, intakeAudioPrompt, intakePrompt, triagePrompt, anonymizeCleanupPrompt } from "./prompts";
import { NEXT_CONTACT_BY_CATEGORY, type TriageResult } from "./fallback.provider";
import { env } from "../../env";

type RemoteTier = {
  kind: "cloud" | "local";
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  audioCapable: boolean;
};

export const CLOUD_COOLDOWN_MS = 60_000;

const cloudCooldownUntil = new Map<string, number>();

export function resetAiTierStateForTests(): void {
  cloudCooldownUntil.clear();
}

function cloudTierKey(tier: RemoteTier): string {
  return `${tier.baseUrl}|${tier.model}`;
}

function remoteTiers(): RemoteTier[] {
  if (env.aiProvider === "fallback") return [];
  const tiers: RemoteTier[] = [];
  if (env.aiBaseUrl && env.aiApiKey && env.aiModel) {
    tiers.push({
      kind: "cloud",
      baseUrl: env.aiBaseUrl,
      apiKey: env.aiApiKey,
      model: env.aiModel,
      timeoutMs: env.aiTimeoutMs,
      audioCapable: true,
    });
  }
  if (env.aiLocalBaseUrl && env.aiLocalModel) {
    tiers.push({
      kind: "local",
      baseUrl: env.aiLocalBaseUrl,
      apiKey: env.aiLocalApiKey,
      model: env.aiLocalModel,
      timeoutMs: env.aiLocalTimeoutMs,
      audioCapable: false,
    });
  }
  return tiers;
}

export function hasRemoteConfig(): boolean {
  return remoteTiers().length > 0;
}

/** True when a configured tier can accept audio input (cloud only today). */
export function hasAudioCapableConfig(): boolean {
  return remoteTiers().some((tier) => tier.audioCapable);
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

function hasAudioPart(content: string | Array<TextPart | AudioPart>): boolean {
  return Array.isArray(content) && content.some((part) => part.type === "input_audio");
}

async function chatWithTier(tier: RemoteTier, content: string | Array<TextPart | AudioPart>): Promise<string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (tier.apiKey) headers.Authorization = `Bearer ${tier.apiKey}`;

  let res: Response;
  try {
    res = await fetch(`${tier.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: tier.model,
        temperature: 0,
        stream: false,
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(tier.timeoutMs),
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

/**
 * Runs one request across tiers, applying `parse` inside the attempt so
 * malformed model output (AI_BAD_JSON / AI_BAD_RESPONSE) also advances
 * to the next tier instead of failing the whole request.
 */
async function chatParsed<T>(
  content: string | Array<TextPart | AudioPart>,
  parse: (raw: string) => T,
): Promise<T> {
  const tiers = remoteTiers();
  if (tiers.length === 0) throw new Error("AI_NOT_CONFIGURED");

  const eligibleTiers = hasAudioPart(content) ? tiers.filter((tier) => tier.audioCapable) : tiers;
  if (eligibleTiers.length === 0) throw new Error("AI_NOT_CONFIGURED");

  let lastCodedError: Error | undefined;
  for (let index = 0; index < eligibleTiers.length; index++) {
    const tier = eligibleTiers[index];
    const hasLaterTier = index < eligibleTiers.length - 1;

    if (tier.kind === "cloud" && hasLaterTier) {
      const downUntil = cloudCooldownUntil.get(cloudTierKey(tier));
      if (downUntil && downUntil > Date.now()) {
        continue;
      }
    }

    try {
      const text = await chatWithTier(tier, content);
      const parsed = parse(text);
      if (tier.kind === "cloud") {
        cloudCooldownUntil.delete(cloudTierKey(tier));
      }
      return parsed;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const isCodedAiError = error instanceof Error && message.startsWith("AI_");
      if (!isCodedAiError) throw error;

      if (tier.kind === "cloud") {
        cloudCooldownUntil.set(cloudTierKey(tier), Date.now() + CLOUD_COOLDOWN_MS);
      }

      lastCodedError = error;
      // Advance to next tier only on coded AI_* errors.
    }
  }

  throw lastCodedError ?? new Error("AI_NOT_CONFIGURED");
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
  const parsed = await chatParsed(intakePrompt(banglaText), (raw) =>
    parseModelOutput(intakeOutputSchema, parseJsonObject(raw)),
  );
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
  const parsed = await chatParsed(
    [
      { type: "text", text: intakeAudioPrompt },
      { type: "input_audio", input_audio: { data: audioBase64, format } },
    ],
    (raw) => parseModelOutput(audioIntakeOutputSchema, parseJsonObject(raw)),
  );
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
  const parsed = await chatParsed(triagePrompt(text), (raw) =>
    parseModelOutput(triageOutputSchema, parseJsonObject(raw)),
  );
  const category = asCategory(parsed.category);
  return { category, urgency: asUrgency(parsed.urgency), nextContact: NEXT_CONTACT_BY_CATEGORY[category] };
}

/**
 * Models occasionally echo the `<note>...</note>` data wrapper used in prompts
 * back in plain-text answers. Strip only a single outer wrapper (repeatedly if
 * nested) so prompt delimiters never leak into user-visible output.
 */
export function unwrapNote(raw: string): string {
  let value = raw.trim();
  const outer = /^<note>\s*([\s\S]*?)\s*<\/note>$/i;
  while (outer.test(value)) {
    value = value.replace(outer, "$1").trim();
  }
  return value;
}

export async function anonymizeCleanupWithRemote(redactedText: string): Promise<string> {
  return chatParsed(anonymizeCleanupPrompt(redactedText), (raw) => {
    const cleaned = unwrapNote(raw);
    if (cleaned.length > MAX_CLEANUP_CHARS) throw new Error("AI_RESPONSE_TOO_LARGE");
    if (!cleaned) throw new Error("AI_EMPTY_RESPONSE");
    return cleaned;
  });
}

export async function followUpWithRemote(summary: string): Promise<string> {
  return chatParsed(followUpPrompt(summary), (raw) => {
    const suggestion = unwrapNote(raw);
    if (!suggestion) throw new Error("AI_EMPTY_RESPONSE");
    if (suggestion.length > MAX_FOLLOW_UP_CHARS) throw new Error("AI_RESPONSE_TOO_LARGE");
    return suggestion;
  });
}
