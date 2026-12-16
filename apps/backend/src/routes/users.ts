import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { requireRole, requireUser } from "../middleware/role";
import {
  adminSetTemporaryPassword,
  listUsers,
  listVolunteers,
  revokeAllUserSessions,
  revokeUserSessions,
  setUserDisabled,
  updateUserRole,
} from "../services/user.service";
import { writeAuditLog } from "../services/audit.service";
import { z } from "zod";

const roleSchema = z.object({ role: z.enum(["volunteer", "team_lead"]) });
const idSchema = z.object({ id: z.string().uuid() });
const disableSchema = z.object({ disabled: z.boolean() });
// bcrypt truncates at 72 bytes; cap by UTF-8 bytes, not characters.
const tempPasswordSchema = z.object({
  password: z.string().min(8).max(200).refine(
    (v) => new TextEncoder().encode(v).byteLength <= 72,
    { message: "Password must be at most 72 UTF-8 bytes." },
  ),
});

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
      await writeAuditLog({ actorUserId: actor.id, action: "user.role_changed", targetType: "user", targetId: id, details: { role } });
      return updated;
    },
    { body: t.Object({ role: t.Union([t.Literal("volunteer"), t.Literal("team_lead")]) }) },
  )
  .patch(
    "/:id/disabled",
    async ({ params, body, user, set }) => {
      const actor = requireUser(user);
      requireRole(actor, ["team_lead"]);
      const { id } = idSchema.parse(params);
      const { disabled } = disableSchema.parse(body);
      if (id === actor.id && disabled) {
        set.status = 400;
        return { error: { message: "You cannot disable your own account.", code: "VALIDATION_ERROR" } };
      }
      const updated = await setUserDisabled(id, disabled);
      if (!updated) {
        set.status = 404;
        return { error: { message: "User not found", code: "NOT_FOUND" } };
      }
      await writeAuditLog({
        actorUserId: actor.id,
        action: disabled ? "user.disabled" : "user.enabled",
        targetType: "user",
        targetId: id,
        details: { disabled },
      });
      return updated;
    },
    { body: t.Object({ disabled: t.Boolean() }) },
  )
  .post(
    "/:id/reset-password",
    async ({ params, body, user, set }) => {
      const actor = requireUser(user);
      requireRole(actor, ["team_lead"]);
      const { id } = idSchema.parse(params);
      const { password } = tempPasswordSchema.parse(body);
      const updated = await adminSetTemporaryPassword(id, password);
      if (!updated) {
        set.status = 404;
        return { error: { message: "User not found", code: "NOT_FOUND" } };
      }
      await writeAuditLog({
        actorUserId: actor.id,
        action: "user.password_reset",
        targetType: "user",
        targetId: id,
        details: { mustResetPassword: true, sessionsRevoked: true },
      });
      return { ok: true, user: updated };
    },
    { body: t.Object({ password: t.String({ minLength: 8, maxLength: 200 }) }) },
  )
  .post("/:id/revoke-sessions", async ({ params, user, set }) => {
    const actor = requireUser(user);
    requireRole(actor, ["team_lead"]);
    const { id } = idSchema.parse(params);
    const updated = await revokeUserSessions(id);
    if (!updated) {
      set.status = 404;
      return { error: { message: "User not found", code: "NOT_FOUND" } };
    }
    await writeAuditLog({
      actorUserId: actor.id,
      action: "user.sessions_revoked",
      targetType: "user",
      targetId: id,
      details: { self: id === actor.id },
    });
    return { ok: true, self: id === actor.id, sessionVersion: updated.sessionVersion };
  })
  .post("/revoke-all-sessions", async ({ user }) => {
    const actor = requireUser(user);
    requireRole(actor, ["team_lead"]);
    const result = await revokeAllUserSessions();
    await writeAuditLog({
      actorUserId: actor.id,
      action: "user.sessions_revoked_all",
      targetType: "user",
      targetId: null,
      details: { count: result.count, selfIncluded: true },
    });
    return { ok: true, ...result, selfIncluded: true };
  });
