import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { loginSchema, registerSchema } from "@campbridge/shared";
import { register, login, revokeSessions } from "../services/auth.service";
import { cookieValue, createSession } from "../utils/session";
import { getAuthenticatedUser } from "../middleware/auth";
import { requireUser } from "../middleware/role";
import { env } from "../env";
import { authAccountRateLimit, authRateLimit, resetPasswordRateLimit } from "../plugins/rate-limit";
import { resetOwnPassword } from "../services/user.service";
import { writeAuditLog } from "../services/audit.service";
import { z } from "zod";

function sessionCookie(value: string, maxAgeSeconds: number) {
  const secure = env.nodeEnv === "production" ? "; Secure" : "";
  return `${env.authCookieName}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

const passwordByteLength = (password: string) => new TextEncoder().encode(password).byteLength;

const resetPasswordSchema = z.object({
  // bcrypt truncates at 72 bytes; cap by UTF-8 bytes, not characters.
  password: z.string().min(8).max(200).refine((v) => passwordByteLength(v) <= 72, {
    message: "Password must be at most 72 UTF-8 bytes.",
  }),
  // Required for voluntary changes; ignored for forced resets and
  // first-password setup on OAuth-created accounts (enforced in service).
  currentPassword: z.string().min(1).max(200).optional(),
});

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
      beforeHandle: [authRateLimit, authAccountRateLimit],
      body: t.Object({ email: t.String(), password: t.String() }),
    }
  )
  .post("/logout", async ({ set, user }) => {
    // Idempotent: always clear the cookie, even when the presented session
    // is already invalid/expired/revoked. The frontend relies on this to
    // break the stale-cookie redirect loop (proxy only sees cookie
    // presence; an invalid cookie would otherwise bounce login<->dashboard).
    if (user) await revokeSessions(user.id);
    set.headers["Set-Cookie"] = sessionCookie("", 0);
    return { ok: true };
  })
  .post(
    "/reset-password",
    async ({ body, user, set }) => {
      const current = requireUser(user);
      const input = resetPasswordSchema.parse(body);
      const updated = await resetOwnPassword(current.id, input);
      if (!updated) {
        return { ok: false };
      }
      // The service bumped sessionVersion (revoking all other sessions);
      // issue a fresh cookie so this client stays signed in.
      set.headers["Set-Cookie"] = sessionCookie(createSession(current.id, updated.sessionVersion), Math.floor(env.sessionTtlMs / 1000));
      await writeAuditLog({
        actorUserId: current.id,
        action: "user.password_reset_completed",
        targetType: "user",
        targetId: current.id,
        details: { self: true },
      });
      return { ok: true };
    },
    {
      beforeHandle: [resetPasswordRateLimit, authAccountRateLimit],
      body: t.Object({
        password: t.String({ minLength: 8, maxLength: 200 }),
        currentPassword: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
      }),
    },
  )
  .get("/me", async ({ cookie }) => {
    const current = await getAuthenticatedUser(cookieValue(cookie?.[env.authCookieName]));
    return { user: current ? { id: current.id, name: current.name, email: current.email, role: current.role, mustResetPassword: current.mustResetPassword } : null };
  });
