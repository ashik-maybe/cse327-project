import { z } from "zod";

export const createSafetySchema = z
  .object({
    clientId: z.string().max(100).optional(),
    incidentType: z.enum(["threat", "harassment", "other"]),
    anonymizedDescription: z.string().min(1).max(10000),
    originalDescription: z.string().max(20000).optional(),
    storeOriginal: z.boolean().optional(),
    approximateLocation: z.string().max(200).optional(),
    urgency: z.enum(["low", "medium", "high", "critical"]),
    occurredAt: z.string().datetime().optional(),
  })
  .refine((input) => !input.storeOriginal || Boolean(input.originalDescription?.trim()), {
    message: "originalDescription is required when storeOriginal is true",
    path: ["originalDescription"],
  });

export const updateSafetySchema = z.object({ status: z.enum(["new", "acknowledged", "resolved"]) });
