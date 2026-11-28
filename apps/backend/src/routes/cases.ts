import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { z } from "zod";
import { createCaseSchema, updateCaseSchema } from "@campbridge/shared";
import { addCaseNote, createCase, exportCasesCsv, findPossibleDuplicateCases, getCase, listCaseNotes, listCaseTimeline, listCases, markCaseContacted, updateCase } from "../services/case.service";
import { requireUser } from "../middleware/role";

const caseQuerySchema = z.object({
  scope: z.enum(["mine", "team"]).optional(),
  status: z.enum(["new", "in_progress", "referred", "resolved"]).optional(),
  urgency: z.enum(["low", "medium", "high", "critical"]).optional(),
  category: z.enum(["shelter", "protection", "food", "wash", "health", "other"]).optional(),
  assignedTo: z.union([z.literal("me"), z.string().uuid()]).optional(),
  createdBy: z.string().uuid().optional(),
  q: z.string().max(200).optional(),
  overdue: z.coerce.boolean().optional(),
  stale: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const caseParamsSchema = z.object({ id: z.string().uuid() });
const caseQueryT = t.Object({
  scope: t.Optional(t.String()),
  status: t.Optional(t.String()),
  urgency: t.Optional(t.String()),
  category: t.Optional(t.String()),
  assignedTo: t.Optional(t.String()),
  createdBy: t.Optional(t.String()),
  q: t.Optional(t.String()),
  overdue: t.Optional(t.String()),
  stale: t.Optional(t.String()),
  page: t.Optional(t.Numeric()),
  limit: t.Optional(t.Numeric()),
});

const createCaseT = t.Object({
  clientId: t.Optional(t.String()),
  summary: t.String(),
  description: t.Optional(t.String()),
  category: t.String(),
  urgency: t.String(),
  status: t.Optional(t.String()),
  locationName: t.Optional(t.String()),
  latitude: t.Optional(t.Numeric()),
  longitude: t.Optional(t.Numeric()),
  nextContact: t.Optional(t.String()),
  nextContactAt: t.Optional(t.String()),
  contactChannel: t.Optional(t.String()),
  contactValue: t.Optional(t.String()),
  contactConsent: t.Optional(t.Boolean()),
  source: t.Optional(t.String()),
  aiAssisted: t.Optional(t.Boolean()),
  aiSource: t.Optional(t.String()),
  clientCreatedAt: t.Optional(t.String()),
});

const updateCaseT = t.Object({
  summary: t.Optional(t.String()),
  description: t.Optional(t.String()),
  category: t.Optional(t.String()),
  urgency: t.Optional(t.String()),
  status: t.Optional(t.String()),
  locationName: t.Optional(t.String()),
  latitude: t.Optional(t.Numeric()),
  longitude: t.Optional(t.Numeric()),
  nextContact: t.Optional(t.String()),
  nextContactAt: t.Optional(t.Nullable(t.String())),
  contactChannel: t.Optional(t.String()),
  contactValue: t.Optional(t.String()),
  contactConsent: t.Optional(t.Boolean()),
  assignedTo: t.Optional(t.String()),
});


export const casesRoute = new Elysia({ prefix: "/api/cases" }).use(authContext)
  .get("/", ({ query, user }) => {
    const current = requireUser(user);
    return listCases(caseQuerySchema.parse(query), current);
  }, { query: caseQueryT })
  .post("/", ({ body, user }) => {
    const current = requireUser(user);
    return createCase(createCaseSchema.parse(body), current.id);
  }, { body: createCaseT })
  .get("/possible-duplicates", ({ query, user }) => {
    const current = requireUser(user);
    const input = z.object({
      summary: z.string().max(2000).optional(),
      contactValue: z.string().max(200).optional(),
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional(),
    }).parse(query);
    return findPossibleDuplicateCases(input, current);
  }, {
    query: t.Object({
      summary: t.Optional(t.String()),
      contactValue: t.Optional(t.String()),
      latitude: t.Optional(t.Numeric()),
      longitude: t.Optional(t.Numeric()),
    }),
  })
  .get("/export", async ({ query, user, set }) => {
    const csv = await exportCasesCsv(caseQuerySchema.parse(query), requireUser(user));
    set.headers["content-type"] = "text/csv; charset=utf-8";
    set.headers["content-disposition"] = `attachment; filename="campbridge-cases-${new Date().toISOString().slice(0,10)}.csv"`;
    return csv;
  }, { query: caseQueryT })
  .get("/:id", async ({ params, user, set }) => {
    const { id } = caseParamsSchema.parse(params);
    const record = await getCase(id, requireUser(user));
    if (!record) {
      set.status = 404;
      return { error: { message: "Case not found", code: "NOT_FOUND" } };
    }
    return record;
  })
  .patch("/:id", async ({ body, params, user, set }) => {
    const { id } = caseParamsSchema.parse(params);
    const updated = await updateCase(id, updateCaseSchema.parse(body), requireUser(user));
    if (!updated) {
      set.status = 404;
      return { error: { message: "Case not found", code: "NOT_FOUND" } };
    }
    return updated;
  }, { body: updateCaseT })
  .post("/:id/mark-contacted", async ({ params, user, set }) => {
    const { id } = caseParamsSchema.parse(params);
    const updated = await markCaseContacted(id, requireUser(user));
    if (!updated) {
      set.status = 404;
      return { error: { message: "Case not found", code: "NOT_FOUND" } };
    }
    return updated;
  })
  .get("/:id/timeline", ({ params, user }) => {
    const { id } = caseParamsSchema.parse(params);
    return listCaseTimeline(id, requireUser(user));
  })
  .post("/:id/notes", ({ body, params, user }) => {
    const { id } = caseParamsSchema.parse(params);
    return addCaseNote(id, requireUser(user), body.note);
  }, { body: t.Object({ note: t.String({ minLength: 1, maxLength: 5000 }) }) })
  .get("/:id/notes", ({ params, user }) => {
    const { id } = caseParamsSchema.parse(params);
    return listCaseNotes(id, requireUser(user));
  });
