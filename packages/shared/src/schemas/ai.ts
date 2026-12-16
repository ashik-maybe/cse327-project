import { z } from "zod";

export const caseIntakeSchema = z
  .object({
    banglaText: z.string().trim().max(4000).optional(),
    audioBase64: z.string().max(700_000).optional(),
    audioMimeType: z.string().max(100).optional(),
    sampleId: z.string().max(50).optional(),
  })
  // audioMimeType is only required on the audio-only path. When sampleId
  // or banglaText is present the service takes those paths and ignores
  // audio, so requiring the MIME type there rejected valid requests.
  .refine((input) => !(input.audioBase64 && !input.banglaText && !input.sampleId) || Boolean(input.audioMimeType), {
    message: "audioMimeType is required with audioBase64",
    path: ["audioMimeType"],
  });

export const anonymizeSchema = z.object({ text: z.string().trim().min(1).max(20000), useAi: z.boolean().optional() });
export const triageSchema = z.object({ text: z.string().trim().min(1).max(4000) });
export const followUpSchema = z.object({
  summary: z.string().trim().min(1).max(4000).optional(),
  category: z.string().trim().max(50).optional(),
});
