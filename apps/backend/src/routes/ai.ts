import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { anonymizeSchema, caseIntakeSchema, followUpSchema, triageSchema } from "@campbridge/shared";
import { requireUser } from "../middleware/role";
import { anonymize, caseIntake, followUp, triage } from "../services/ai/ai.service";
import { aiRateLimit } from "../plugins/rate-limit";
const aiBodyT = t.Object({
  banglaText: t.Optional(t.String()),
  sampleId: t.Optional(t.String()),
  audioBase64: t.Optional(t.String()),
  audioMimeType: t.Optional(t.String()),
  text: t.Optional(t.String()),
  summary: t.Optional(t.String()),
  category: t.Optional(t.String()),
  useAi: t.Optional(t.Boolean()),
});

/**
 * Maps classified AI service errors to HTTP responses, preserving the
 * config/auth/rate-limit/timeout distinctions. Returns null for errors it
 * does not own (caller rethrows → global 500).
 */
function mapAiError(error: unknown, set: any): unknown {
  const code = error instanceof Error ? error.message : "";
  const table: Record<string, { status: number; responseCode: string; message: string }> = {
    AI_NOT_CONFIGURED: { status: 503, responseCode: "AI_NOT_CONFIGURED", message: "AI endpoint is not configured on the server. Use text intake or contact an administrator." },
    AI_PROVIDER_AUTH_FAILED: { status: 502, responseCode: "AI_PROVIDER_AUTH_FAILED", message: "The AI provider rejected the server credentials. Contact an administrator." },
    AI_RATE_LIMITED: { status: 429, responseCode: "RATE_LIMITED", message: "Too many AI requests. Wait a moment and try again." },
    AI_TIMEOUT: { status: 408, responseCode: "TIMEOUT", message: "AI analysis timed out. Try again." },
    AI_NETWORK_ERROR: { status: 502, responseCode: "NETWORK_ERROR", message: "Could not reach the AI service. Try again." },
    AI_UPSTREAM_ERROR: { status: 502, responseCode: "AI_UPSTREAM_ERROR", message: "The AI service returned an error. Try again." },
    AI_BAD_RESPONSE: { status: 502, responseCode: "AI_BAD_RESPONSE", message: "The AI service returned an unusable response. Try again." },
  };
  const mapped = table[code];
  if (!mapped) return null;
  set.status = mapped.status;
  return { error: { message: mapped.message, code: mapped.responseCode } };
}


export const aiRoute = new Elysia({ prefix: "/api/ai" }).use(authContext)
  .post("/case-intake", async ({ body, user, set }) => {
    requireUser(user);
    const input = caseIntakeSchema.parse(body);
    try {
      return await caseIntake(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "SAMPLE_NOT_FOUND" || message === "TEXT_REQUIRED") {
        set.status = 400;
        return { error: { message: message === "SAMPLE_NOT_FOUND" ? "Unknown sampleId" : "Provide banglaText, sampleId or audio", code: "VALIDATION_ERROR" } };
      }
      if (message === "AUDIO_REQUIRES_AI") {
        set.status = 400;
        return { error: { message: "Audio intake requires a configured AI endpoint; use banglaText or sampleId", code: "AI_UNAVAILABLE" } };
      }
      if (message === "AUDIO_FORMAT_UNSUPPORTED") {
        set.status = 400;
        return { error: { message: "Audio intake supports wav, mp3, webm, ogg, mp4, or m4a audio; use banglaText or sampleId", code: "AUDIO_FORMAT_UNSUPPORTED" } };
      }
      if (message === "AUDIO_TIMEOUT") {
        set.status = 408;
        return { error: { message: "Audio analysis timed out. Try a shorter clip or try again.", code: "TIMEOUT" } };
      }
      if (message === "AUDIO_RATE_LIMITED") {
        set.status = 429;
        return { error: { message: "Too many AI requests. Wait a moment and try again.", code: "RATE_LIMITED" } };
      }
      if (message === "AUDIO_NETWORK_ERROR") {
        set.status = 502;
        return { error: { message: "Could not reach the AI service for audio analysis. Try again.", code: "NETWORK_ERROR" } };
      }
      if (message === "AUDIO_TRANSCRIPTION_FAILED") {
        set.status = 502;
        return { error: { message: "Audio could not be analyzed. Try a shorter or clearer clip, or fill the form manually.", code: "AUDIO_TRANSCRIPTION_FAILED" } };
      }
      const mapped = mapAiError(error, set);
      if (mapped) return mapped;
      throw error;
    }
  }, { body: aiBodyT, beforeHandle: aiRateLimit })
  .post("/triage", async ({ body, user, set }) => {
    requireUser(user);
    try {
      return await triage(triageSchema.parse(body).text);
    } catch (error) {
      const mapped = mapAiError(error, set);
      if (mapped) return mapped;
      throw error;
    }
  }, { body: aiBodyT, beforeHandle: aiRateLimit })
  .post("/anonymize", async ({ body, user, set }) => {
    requireUser(user);
    const input = anonymizeSchema.parse(body);
    try {
      return await anonymize(input.text, input.useAi);
    } catch (error) {
      const mapped = mapAiError(error, set);
      if (mapped) return mapped;
      throw error;
    }
  }, { body: aiBodyT, beforeHandle: aiRateLimit })
  .post("/follow-up", async ({ body, user, set }) => {
    requireUser(user);
    try {
      const input = followUpSchema.parse(body);
      return await followUp(input.summary, input.category);
    } catch (error) {
      const mapped = mapAiError(error, set);
      if (mapped) return mapped;
      throw error;
    }
  }, { body: aiBodyT, beforeHandle: aiRateLimit });
