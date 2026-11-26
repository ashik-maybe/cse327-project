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
        return { error: { message: "Audio intake supports wav, mp3, webm, ogg, mp4, or m4a audio; use banglaText or sampleId", code: "VALIDATION_ERROR" } };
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
