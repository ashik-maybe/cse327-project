import {
  followUpWithFallback,
  summarizeWithFallback,
  triageWithFallback,
} from "./fallback.provider";
import {
  followUpWithRemote,
  hasRemoteConfig,
  intakeAudioWithRemote,
  intakeWithRemote,
  triageWithRemote,
} from "./openai.provider";
import { anonymizeText } from "./anonymizer";
import { env } from "../../env";

export type AiProvider = "remote" | "fallback" | "regex" | "regex+remote" | "sample";

export type CaseIntakeInput = {
  banglaText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  sampleId?: string;
};

export type TriageFields = {
  category: string;
  urgency: string;
  nextContact: string;
};

// Stable demo fixtures so the demo works with no remote AI configured.
const SAMPLE_FIXTURES: Record<string, { banglaText: string; englishSummary: string } & TriageFields> = {
  "sample-1": {
    banglaText: "আমার পরিবারের ঘরের ছাউনি ভেঙে গেছে। বৃষ্টিতে সব ভিজে যাচ্ছে, ছোট বাচ্চাদের সাথে ছিলাম।",
    englishSummary: "Family's shelter roof has collapsed and belongings are getting wet in the rain; children are in the household.",
    category: "shelter",
    urgency: "high",
    nextContact: "Shelter Focal Point",
  },
  "sample-2": {
    banglaText: "আমার মায়ের তিনদিন ধরে জ্বর, ওষুধ নেই। হাসপাতালে যেতে পারছি না।",
    englishSummary: "Mother has had a fever for three days with no medicine and cannot reach the hospital.",
    category: "health",
    urgency: "medium",
    nextContact: "Health Post",
  },
  "sample-3": {
    banglaText: "এই সপ্তাহে আমাদের পরিবার রেশন পায়নি। চাল-ডাল প্রায় শেষ।",
    englishSummary: "Household did not receive this week's ration; rice and lentils are nearly finished.",
    category: "food",
    urgency: "medium",
    nextContact: "Food Distribution Point",
  },
};

export function listSampleFixtureIds(): string[] {
  return Object.keys(SAMPLE_FIXTURES);
}

/**
 * In AI_PROVIDER=remote mode a missing/partial configuration is an
 * explicit error, never a silent fallback. In auto mode callers fall back
 * to the deterministic provider as before.
 */
function assertRemoteModeConfigured() {
  if (env.aiProvider === "remote" && !hasRemoteConfig()) {
    throw new Error("AI_NOT_CONFIGURED");
  }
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

export async function caseIntake(input: CaseIntakeInput) {
  if (input.sampleId) {
    const fixture = SAMPLE_FIXTURES[input.sampleId];
    if (!fixture) throw new Error("SAMPLE_NOT_FOUND");
    return {
      englishSummary: fixture.englishSummary,
      category: fixture.category,
      urgency: fixture.urgency,
      nextContact: fixture.nextContact,
      originalText: fixture.banglaText,
      provider: "sample" as const,
    };
  }

  if (input.audioBase64 && !input.banglaText) {
    assertRemoteModeConfigured();
    if (!hasRemoteConfig()) throw new Error("AUDIO_REQUIRES_AI");
    try {
      const result = await intakeAudioWithRemote(input.audioBase64, input.audioMimeType ?? "audio/wav");
      return {
        englishSummary: result.englishSummary,
        category: result.category,
        urgency: result.urgency,
        nextContact: result.nextContact,
        originalText: result.transcript,
        provider: "remote" as const,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg === "AUDIO_FORMAT_UNSUPPORTED" || msg === "AI_NOT_CONFIGURED") throw error;
      const classified = classifyRemoteError(error).message;
      if (classified === "AI_TIMEOUT") throw new Error("AUDIO_TIMEOUT");
      if (classified === "AI_RATE_LIMITED") throw new Error("AUDIO_RATE_LIMITED");
      if (classified === "AI_PROVIDER_AUTH_FAILED") throw new Error("AI_PROVIDER_AUTH_FAILED");
      if (classified === "AI_NETWORK_ERROR") throw new Error("AUDIO_NETWORK_ERROR");
      if (classified === "AI_BAD_RESPONSE" || classified === "AI_UPSTREAM_ERROR") {
        throw new Error("AUDIO_TRANSCRIPTION_FAILED");
      }
      // Unknown defect: let it surface as a 500 instead of a fake
      // "transcription failed".
      throw error;
    }
  }

  const text = (input.banglaText ?? "").trim();
  if (!text) throw new Error("TEXT_REQUIRED");

  assertRemoteModeConfigured();
  if (hasRemoteConfig()) {
    try {
      const result = await intakeWithRemote(text);
      return { ...result, originalText: text, provider: "remote" as const };
    } catch (error) {
      if (env.aiProvider === "remote") throw classifyRemoteError(error);
      // auto mode: fall through to deterministic fallback
    }
  }
  const triage = triageWithFallback(text);
  return {
    englishSummary: summarizeWithFallback(text, triage.category),
    ...triage,
    originalText: text,
    provider: "fallback" as const,
  };
}

export async function triage(text: string) {
  assertRemoteModeConfigured();
  if (hasRemoteConfig()) {
    try {
      const result = await triageWithRemote(text);
      return { ...result, provider: "remote" as const };
    } catch (error) {
      if (env.aiProvider === "remote") throw classifyRemoteError(error);
      // auto mode: fall through to deterministic fallback
    }
  }
  return { ...triageWithFallback(text), provider: "fallback" as const };
}

export async function anonymize(text: string, useRemote?: boolean) {
  return anonymizeText(text, useRemote ?? false);
}

export async function followUp(summary?: string, category?: string) {
  const basis = summary ?? (category ? `Case category: ${category}` : "");
  if (basis) {
    assertRemoteModeConfigured();
    if (hasRemoteConfig()) {
      try {
        const suggestion = await followUpWithRemote(basis);
        if (suggestion) return { suggestion, provider: "remote" as const };
      } catch (error) {
        if (env.aiProvider === "remote") throw classifyRemoteError(error);
        // auto mode: fall through to deterministic fallback
      }
    }
    return { suggestion: followUpWithFallback(basis), provider: "fallback" as const };
  }
  return {
    suggestion: "Check in with the household within 48 hours and confirm the referral was received.",
    provider: "fallback" as const,
  };
}
