import { z } from "zod";

const caseStatus = z.enum(["new", "in_progress", "referred", "resolved"]);
const caseUrgency = z.enum(["low", "medium", "high", "critical"]);
const caseCategory = z.enum(["shelter", "protection", "food", "wash", "health", "other"]);
const contactChannel = z.enum(["phone", "whatsapp", "other", "none"]);

export const createCaseSchema = z.object({
  clientId: z.string().max(100).optional(),
  summary: z.string().min(1).max(2000),
  description: z.string().max(10000).optional(),
  category: caseCategory,
  urgency: caseUrgency,
  status: caseStatus.optional(),
  locationName: z.string().max(200).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  nextContact: z.string().max(200).optional(),
  nextContactAt: z.string().datetime().optional(),
  contactChannel: contactChannel.optional(),
  contactValue: z.string().max(200).optional(),
  contactConsent: z.boolean().optional(),
  source: z.enum(["manual", "voice"]).optional(),
  aiAssisted: z.boolean().optional(),
  aiSource: z.string().max(50).optional(),
  clientCreatedAt: z.string().datetime().optional(),
});

// Updates may only touch workflow and case content. Server-managed fields
// (clientId, createdBy, source, aiSource, clientCreatedAt) are excluded.
export const updateCaseSchema = z.object({
  summary: z.string().min(1).max(2000).optional(),
  description: z.string().max(10000).optional(),
  category: caseCategory.optional(),
  urgency: caseUrgency.optional(),
  status: caseStatus.optional(),
  locationName: z.string().max(200).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  nextContact: z.string().max(200).optional(),
  nextContactAt: z.string().datetime().nullable().optional(),
  contactChannel: contactChannel.optional(),
  contactValue: z.string().max(200).optional(),
  contactConsent: z.boolean().optional(),
  assignedTo: z.string().uuid().nullable().optional(),
});
