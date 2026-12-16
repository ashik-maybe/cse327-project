import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { z } from "zod";
import { createSafetySchema, updateSafetySchema } from "@campbridge/shared";
import { requireUser } from "../middleware/role";
import { createSafetyReport, getSafetyReport, listSafetyEvents, listSafetyReports, updateSafetyReport } from "../services/safety";

const safetyQuerySchema = z.object({
  status: z.enum(["new", "acknowledged", "in_progress", "needs_follow_up", "resolved", "safe"]).optional(),
  urgency: z.enum(["low", "medium", "high", "critical"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const safetyParamsSchema = z.object({ id: z.string().uuid() });
const safetyQueryT = t.Object({
  status: t.Optional(t.String()),
  urgency: t.Optional(t.String()),
  page: t.Optional(t.Numeric()),
  limit: t.Optional(t.Numeric()),
});

const createSafetyT = t.Object({
  clientId: t.Optional(t.String()),
  incidentType: t.String(),
  anonymizedDescription: t.String(),
  originalDescription: t.Optional(t.String()),
  storeOriginal: t.Optional(t.Boolean()),
  approximateLocation: t.Optional(t.String()),
  urgency: t.String(),
  occurredAt: t.Optional(t.String()),
});


export const safetyRoute = new Elysia({ prefix: "/api/safety" }).use(authContext)
  .get("/", ({ query, user }) => listSafetyReports(safetyQuerySchema.parse(query), requireUser(user)), {
    query: safetyQueryT,
  })
  .post("/", ({ body, user }) => {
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
  }, { body: createSafetyT })
  .get("/:id", async ({ params, user, set }) => {
    const { id } = safetyParamsSchema.parse(params);
    const record = await getSafetyReport(id, requireUser(user));
    if (!record) {
      set.status = 404;
      return { error: { message: "Safety report not found", code: "NOT_FOUND" } };
    }
    return record;
  })
  .get("/:id/events", async ({ params, user, set }) => {
    const { id } = safetyParamsSchema.parse(params);
    const items = await listSafetyEvents(id, requireUser(user));
    if (!items) {
      set.status = 404;
      return { error: { message: "Safety report not found", code: "NOT_FOUND" } };
    }
    return items;
  })
  .patch("/:id", async ({ params, body, user, set }) => {
    const { id } = safetyParamsSchema.parse(params);
    const record = await updateSafetyReport(id, updateSafetySchema.parse(body), requireUser(user));
    if (!record) {
      set.status = 404;
      return { error: { message: "Safety report not found", code: "NOT_FOUND" } };
    }
    return record;
  }, {
    body: t.Any(),
  });
