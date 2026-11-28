import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { requireRole, requireUser } from "../middleware/role";
import { listUsers, listVolunteers, updateUserRole } from "../services/user.service";
import { z } from "zod";

const roleSchema = z.object({ role: z.enum(["volunteer", "team_lead"]) });
const idSchema = z.object({ id: z.string().uuid() });

export const usersRoute = new Elysia({ prefix: "/api/users" }).use(authContext)
  .get("/volunteers", ({ user }) => {
    requireRole(user, ["team_lead"]);
    return listVolunteers();
  })
  .get("/", ({ user }) => {
    requireRole(user, ["team_lead"]);
    return listUsers();
  })
  .patch(
    "/:id/role",
    async ({ params, body, user, set }) => {
      const actor = requireUser(user);
      requireRole(actor, ["team_lead"]);
      const { id } = idSchema.parse(params);
      const { role } = roleSchema.parse(body);
      if (id === actor.id && role !== "team_lead") {
        set.status = 400;
        return { error: { message: "You cannot demote your own account.", code: "VALIDATION_ERROR" } };
      }
      const updated = await updateUserRole(id, role);
      if (!updated) {
        set.status = 404;
        return { error: { message: "User not found", code: "NOT_FOUND" } };
      }
      return updated;
    },
    { body: t.Object({ role: t.Union([t.Literal("volunteer"), t.Literal("team_lead")]) }) },
  );
