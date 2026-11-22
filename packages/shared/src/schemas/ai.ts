import { z } from "zod";

export const caseIntakeSchema = z
  .object({
    banglaText: z.string().max(4000).optional(),
    audioBase64: z.string().max(700_000).optional(),
    audioMimeType: z.string().max(100).optional(),
    includeTriage: z.boolean().optional(),
    sampleId: z.string().max(50).optional(),
  })
  .refine((input) => !input.audioBase64 || Boolean(input.audioMimeType), {
    message: "audioMimeType is required with audioBase64",
    path: ["audioMimeType"],
  });

export const anonymizeSchema = z.object({ text: z.string().min(1).max(20000), useAi: z.boolean().optional() });
export const triageSchema = z.object({ text: z.string().min(1).max(4000) });
export const followUpSchema = z.object({
  caseId: z.string().max(100).optional(),
  summary: z.string().min(1).max(4000).optional(),
  category: z.string().max(50).optional(),
});
