import { Elysia, t } from "elysia";
import { z } from "zod";
import { createCaseSchema, updateCaseSchema } from "@campbridge/shared";
import { addCaseNote, createCase, getCase, listCaseNotes, listCases, updateCase } from "../services/case.service";
import { requireUser } from "../middleware/role";

const caseQuerySchema = z.object({
  scope: z.enum(["mine", "team"]).optional(),
  status: z.enum(["new", "in_progress", "referred", "resolved"]).optional(),
  urgency: z.enum(["low", "medium", "high", "critical"]).optional(),
  category: z.enum(["shelter", "protection", "food", "wash", "health", "other"]).optional(),
  assignedTo: z.string().uuid().optional(),
  createdBy: z.string().uuid().optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const caseParamsSchema = z.object({ id: z.string().uuid() });

export const casesRoute = new Elysia({ prefix: "/api/cases" })
  .get("/", ({ query, user }: any) => {
    const current = requireUser(user);
    return listCases(caseQuerySchema.parse(query), current);
  }, { query: t.Any() })
  .post("/", ({ body, user }: any) => {
    const current = requireUser(user);
    return createCase(createCaseSchema.parse(body), current.id);
  }, { body: t.Any() })
  .get("/:id", async ({ params, user, set }: any) => {
    const { id } = caseParamsSchema.parse(params);
    const record = await getCase(id, requireUser(user));
    if (!record) {
      set.status = 404;
      return { error: { message: "Case not found", code: "NOT_FOUND" } };
    }
    return record;
  })
  .patch("/:id", async ({ body, params, user, set }: any) => {
    const { id } = caseParamsSchema.parse(params);
    const updated = await updateCase(id, updateCaseSchema.parse(body), requireUser(user));
    if (!updated) {
      set.status = 404;
      return { error: { message: "Case not found", code: "NOT_FOUND" } };
    }
    return updated;
  }, { body: t.Any() })
  .post("/:id/notes", ({ body, params, user }: any) => {
    const { id } = caseParamsSchema.parse(params);
    return addCaseNote(id, requireUser(user), body.note);
  }, { body: t.Object({ note: t.String({ minLength: 1, maxLength: 5000 }) }) })
  .get("/:id/notes", ({ params, user }: any) => {
    const { id } = caseParamsSchema.parse(params);
    return listCaseNotes(id, requireUser(user));
  });
