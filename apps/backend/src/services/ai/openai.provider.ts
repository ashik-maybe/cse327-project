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

type AudioPart = { type: "input_audio"; input_audio: { data: string; format: "wav" | "mp3" | "webm" | "ogg" | "mp4" | "m4a" } };
type TextPart = { type: "text"; text: string };

async function chat(content: string | Array<TextPart | AudioPart>): Promise<string> {
  const config = remoteConfig();
  if (!config.enabled) throw new Error("AI_NOT_CONFIGURED");
  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      messages: [{ role: "user", content }],
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (!res.ok) throw new Error(`AI_HTTP_${res.status}`);
  const data = (await res.json()) as {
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
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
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
  const parsed = parseJsonObject(raw);
  const category = asCategory(parsed.category);
  return {
    englishSummary: String(parsed.englishSummary ?? "").trim() || "Summary unavailable.",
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
  const parsed = parseJsonObject(raw);
  const category = asCategory(parsed.category);
  return {
    transcript: String(parsed.transcript ?? "").trim(),
    englishSummary: String(parsed.englishSummary ?? "").trim() || "Summary unavailable.",
    category,
    urgency: asUrgency(parsed.urgency),
    nextContact: NEXT_CONTACT_BY_CATEGORY[category],
  };
}

export async function triageWithRemote(text: string): Promise<TriageResult> {
  const raw = await chat(triagePrompt(text));
  const parsed = parseJsonObject(raw);
  const category = asCategory(parsed.category);
  return { category, urgency: asUrgency(parsed.urgency), nextContact: NEXT_CONTACT_BY_CATEGORY[category] };
}

export async function anonymizeCleanupWithRemote(redactedText: string): Promise<string> {
  return (await chat(anonymizeCleanupPrompt(redactedText))).trim();
}

export async function followUpWithRemote(summary: string): Promise<string> {
  return (await chat(followUpPrompt(summary))).trim();
}
