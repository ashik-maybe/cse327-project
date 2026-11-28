import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { loginSchema, registerSchema } from "@campbridge/shared";
import { register, login, revokeSessions } from "../services/auth.service";
import { cookieValue } from "../utils/session";
import { getAuthenticatedUser } from "../middleware/auth";
import { requireUser } from "../middleware/role";
import { env } from "../env";
import { authRateLimit } from "../plugins/rate-limit";
import { clearOwnMustResetPassword } from "../services/user.service";
import { writeAuditLog } from "../services/audit.service";
import { z } from "zod";

function sessionCookie(value: string, maxAgeSeconds: number) {
  const secure = env.nodeEnv === "production" ? "; Secure" : "";
  return `${env.authCookieName}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

const resetPasswordSchema = z.object({ password: z.string().min(8).max(200) });

export const authRoute = new Elysia({ prefix: "/api/auth" }).use(authContext)
  .post(
    "/register",
    async ({ body }) => {
      const input = registerSchema.parse(body);
      // Role escalation is not allowed via public registration.
      return register({ ...input, role: "volunteer" });
    },
    {
      beforeHandle: authRateLimit,
      body: t.Object({
        name: t.String(),
        email: t.String(),
        password: t.String(),
      }),
    }
  )
  .post(
    "/login",
    async ({ body, set }) => {
      const input = loginSchema.parse(body);
      const result = await login(input.email, input.password);
      set.headers["Set-Cookie"] = sessionCookie(result.session, Math.floor(env.sessionTtlMs / 1000));
      return { user: result.user };
    },
    {
      beforeHandle: authRateLimit,
      body: t.Object({ email: t.String(), password: t.String() }),
    }
  )
  .post("/logout", async ({ set, user }) => {
    const current = requireUser(user);
    await revokeSessions(current.id);
    set.headers["Set-Cookie"] = sessionCookie("", 0);
    return { ok: true };
  })
  .post(
    "/reset-password",
    async ({ body, user }) => {
      const current = requireUser(user);
      const { password } = resetPasswordSchema.parse(body);
      const updated = await clearOwnMustResetPassword(current.id, password);
      if (!updated) {
        return { ok: false };
      }
      await writeAuditLog({
        actorUserId: current.id,
        action: "user.password_reset_completed",
        targetType: "user",
        targetId: current.id,
        details: { self: true },
      });
      return { ok: true };
    },
    { body: t.Object({ password: t.String({ minLength: 8, maxLength: 200 }) }) },
  )
  .get("/me", async ({ cookie }) => {
    const current = await getAuthenticatedUser(cookieValue(cookie?.[env.authCookieName]));
    return { user: current ? { id: current.id, name: current.name, email: current.email, role: current.role, mustResetPassword: current.mustResetPassword } : null };
  });
