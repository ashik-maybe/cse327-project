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
});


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
      throw error;
    }
  }, { body: aiBodyT, beforeHandle: aiRateLimit })
  .post("/triage", ({ body, user }) => {
    requireUser(user);
    return triage(triageSchema.parse(body).text);
  }, { body: aiBodyT, beforeHandle: aiRateLimit })
  .post("/anonymize", ({ body, user }) => {
    requireUser(user);
    const input = anonymizeSchema.parse(body);
    return anonymize(input.text, input.useAi);
  }, { body: aiBodyT, beforeHandle: aiRateLimit })
  .post("/follow-up", ({ body, user }) => {
    requireUser(user);
    const input = followUpSchema.parse(body);
    return followUp(input.summary, input.category);
  }, { body: aiBodyT, beforeHandle: aiRateLimit });
