import { z } from "zod";

export const safetyStatusSchema = z.enum(["new", "acknowledged", "in_progress", "needs_follow_up", "resolved", "safe"]);
export const safetyUrgencySchema = z.enum(["low", "medium", "high", "critical"]);

export const createSafetySchema = z
  .object({
    clientId: z.string().max(100).optional(),
    incidentType: z.enum(["threat", "harassment", "other"]),
    anonymizedDescription: z.string().min(1).max(10000),
    originalDescription: z.string().max(20000).optional(),
    storeOriginal: z.boolean().optional(),
    approximateLocation: z.string().max(200).optional(),
    urgency: safetyUrgencySchema,
    occurredAt: z.string().datetime().optional(),
  })
  .refine((input) => !input.storeOriginal || Boolean(input.originalDescription?.trim()), {
    message: "originalDescription is required when storeOriginal is true",
    path: ["originalDescription"],
  });

export const updateSafetySchema = z.object({
  status: safetyStatusSchema.optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  needsFollowUp: z.boolean().optional(),
  responseChecklist: z.array(z.object({ label: z.string().min(1).max(200), done: z.boolean() })).max(20).optional(),
}).refine((v) => Object.keys(v).length > 0, { message: "At least one field must be provided" });
