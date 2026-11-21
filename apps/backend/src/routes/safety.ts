import { Elysia, t } from "elysia";
import { z } from "zod";
import { createSafetySchema, updateSafetySchema } from "@campbridge/shared";
import { requireUser } from "../middleware/role";
import { createSafetyReport, getSafetyReport, listSafetyReports, updateSafetyReportStatus } from "../services/safety";

const safetyQuerySchema = z.object({
  status: z.enum(["new", "acknowledged", "resolved"]).optional(),
  urgency: z.enum(["low", "medium", "high", "critical"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const safetyParamsSchema = z.object({ id: z.string().uuid() });

export const safetyRoute = new Elysia({ prefix: "/api/safety" })
  .get("/", ({ query, user }: any) => listSafetyReports(safetyQuerySchema.parse(query), requireUser(user)), {
    query: t.Any(),
  })
  .post("/", ({ body, user }: any) => {
    const input = createSafetySchema.parse(body);
    return createSafetyReport({
      clientId: input.clientId?.trim() || undefined,
      incidentType: input.incidentType,
      anonymizedDescription: input.anonymizedDescription,
      originalDescription: input.storeOriginal ? input.originalDescription : undefined,
      storeOriginal: input.storeOriginal ?? false,
      approximateLocation: input.approximateLocation,
      urgency: input.urgency,
      occurredAt: input.occurredAt ? new Date(input.occurredAt) : undefined,
    }, requireUser(user));
  }, { body: t.Any() })
  .get("/:id", async ({ params, user, set }: any) => {
    const { id } = safetyParamsSchema.parse(params);
    const record = await getSafetyReport(id, requireUser(user));
    if (!record) {
      set.status = 404;
      return { error: { message: "Safety report not found", code: "NOT_FOUND" } };
    }
    return record;
  })
  .patch("/:id", async ({ params, body, user, set }: any) => {
    const { id } = safetyParamsSchema.parse(params);
    const record = await updateSafetyReportStatus(id, updateSafetySchema.parse(body).status, requireUser(user));
    if (!record) {
      set.status = 404;
      return { error: { message: "Safety report not found", code: "NOT_FOUND" } };
    }
    return record;
  }, {
    body: t.Any(),
  });
