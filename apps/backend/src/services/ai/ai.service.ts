import {
  followUpWithFallback,
  summarizeWithFallback,
  triageWithFallback,
} from "./fallback.provider";
import {
  audioFormat,
  classifyRemoteError,
  followUpWithRemote,
  hasAudioCapableConfig,
  hasRemoteConfig,
  intakeAudioWithRemote,
  intakeWithRemote,
  triageWithRemote,
} from "./openai.provider";
import { hasWhisperConfig, transcribeAudio } from "./transcribe.provider";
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

type CaseIntakeDeps = {
  transcribe?: typeof transcribeAudio;
};

function mapCloudAudioError(error: unknown): Error {
  const msg = error instanceof Error ? error.message : "";
  if (msg === "AUDIO_FORMAT_UNSUPPORTED" || msg === "AI_NOT_CONFIGURED") {
    return error instanceof Error ? error : new Error(String(error));
  }
  const classified = classifyRemoteError(error).message;
  if (classified === "AI_TIMEOUT") return new Error("AUDIO_TIMEOUT");
  if (classified === "AI_RATE_LIMITED") return new Error("AUDIO_RATE_LIMITED");
  if (classified === "AI_PROVIDER_AUTH_FAILED") return new Error("AI_PROVIDER_AUTH_FAILED");
  if (classified === "AI_NETWORK_ERROR") return new Error("AUDIO_NETWORK_ERROR");
  if (classified === "AI_BAD_RESPONSE" || classified === "AI_UPSTREAM_ERROR") {
    return new Error("AUDIO_TRANSCRIPTION_FAILED");
  }
  // Unknown defect: let it surface as a 500 instead of masking it.
  return error instanceof Error ? error : new Error(String(error));
}

const KNOWN_CLOUD_AUDIO_FAILURES = new Set([
  "AI_TIMEOUT",
  "AI_RATE_LIMITED",
  "AI_PROVIDER_AUTH_FAILED",
  "AI_NETWORK_ERROR",
  "AI_BAD_RESPONSE",
  "AI_UPSTREAM_ERROR",
]);

function isKnownCloudAudioFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : "";
  if (msg === "AUDIO_FORMAT_UNSUPPORTED" || msg === "AI_NOT_CONFIGURED") return false;
  const classified = classifyRemoteError(error).message;
  return KNOWN_CLOUD_AUDIO_FAILURES.has(classified);
}

function mapWhisperError(error: unknown): Error {
  const msg = error instanceof Error ? error.message : "";
  if (msg === "AUDIO_FORMAT_UNSUPPORTED") return error as Error;
  if (msg === "WHISPER_UNREACHABLE") return new Error("AUDIO_NETWORK_ERROR");
  if (
    msg === "WHISPER_EMPTY_TRANSCRIPT" ||
    msg === "WHISPER_BAD_RESPONSE" ||
    msg === "WHISPER_FFMPEG_FAILED"
  ) {
    return new Error("AUDIO_TRANSCRIPTION_FAILED");
  }
  // Unknown defect: let it surface as a 500 instead of a fake
  // "transcription failed".
  return error instanceof Error ? error : new Error(String(error));
}

export async function caseIntake(input: CaseIntakeInput, deps: CaseIntakeDeps = {}) {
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
    const mime = input.audioMimeType ?? "audio/wav";
    // Upfront format validation so an unsupported mime never calls either
    // provider (both providers also enforce this, but this makes the
    // "no fallback on bad format" rule explicit and order-independent).
    if (!audioFormat(mime)) throw new Error("AUDIO_FORMAT_UNSUPPORTED");

    const transcribe = deps.transcribe ?? transcribeAudio;

    if (hasAudioCapableConfig()) {
      try {
        const result = await intakeAudioWithRemote(input.audioBase64, mime);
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
        if (!isKnownCloudAudioFailure(error)) {
          // Unknown defect: rethrow raw (no fallback, no masking).
          throw error;
        }
        if (!hasWhisperConfig()) {
          throw mapCloudAudioError(error);
        }
        // Known cloud failure + whisper configured: fall back to local whisper.
        let transcript: string;
        try {
          transcript = await transcribe(input.audioBase64, mime);
        } catch (whisperError) {
          throw mapWhisperError(whisperError);
        }
        return await caseIntake({ banglaText: transcript }, deps);
      }
    }

    if (hasWhisperConfig()) {
      // Whisper-only path: do not assert remote-mode config before whisper;
      // the text recursion handles text-tier semantics (existing behavior).
      let transcript: string;
      try {
        transcript = await transcribe(input.audioBase64, mime);
      } catch (error) {
        throw mapWhisperError(error);
      }
      return await caseIntake({ banglaText: transcript }, deps);
    }

    // Neither audio tier configured.
    assertRemoteModeConfigured();
    if (!hasAudioCapableConfig()) throw new Error("AUDIO_REQUIRES_AI");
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
