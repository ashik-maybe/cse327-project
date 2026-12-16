import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { z } from "zod";
import { createServicePointSchema, updateServicePointSchema } from "@campbridge/shared";
import { requireRole, requireUser } from "../middleware/role";
import { createServicePoint, deleteServicePoint, listServicePoints, updateServicePoint } from "../services/service-point.service";

const pointBody = t.Object({
  name: t.Optional(t.String()),
  category: t.Optional(t.String()),
  area: t.Optional(t.String()),
  description: t.Optional(t.String()),
  contactNote: t.Optional(t.String()),
  latitude: t.Optional(t.Numeric()),
  longitude: t.Optional(t.Numeric()),
  openingHours: t.Optional(t.String()),
  isActive: t.Optional(t.Boolean()),
});
const pointParamsSchema = z.object({ id: z.string().uuid() });

export const servicePointsRoute = new Elysia({ prefix: "/api/service-points" }).use(authContext)
  .get(
    "/",
    ({ query, user }) => {
      const current = requireUser(user);
      return listServicePoints({
        category: query.category,
        includeInactive: query.includeInactive === "true" && current.role === "team_lead",
      });
    },
    {
      query: t.Object({
        category: t.Optional(t.String()),
        includeInactive: t.Optional(t.String()),
      }),
    }
  )
  .post(
    "/",
    ({ body, user }) => {
      requireRole(user, ["team_lead"]);
      return createServicePoint(createServicePointSchema.parse(body));
    },
    { body: pointBody }
  )
  .patch(
    "/:id",
    async ({ body, params, user, set }) => {
      requireRole(user, ["team_lead"]);
      const { id } = pointParamsSchema.parse(params);
      const rows = await updateServicePoint(id, updateServicePointSchema.parse(body));
      if (rows.length === 0) {
        set.status = 404;
        return { error: { message: "Service point not found", code: "NOT_FOUND" } };
      }
      return rows;
    },
    { body: pointBody }
  )
  .delete("/:id", async ({ params, user, set }) => {
    requireRole(user, ["team_lead"]);
    const { id } = pointParamsSchema.parse(params);
    const rows = await deleteServicePoint(id);
    if (rows.length === 0) {
      set.status = 404;
      return { error: { message: "Service point not found", code: "NOT_FOUND" } };
    }
    return rows;
  });
