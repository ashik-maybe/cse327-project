import { Elysia, t } from "elysia";
import { authContext } from "../middleware/auth";
import { loginSchema, registerSchema } from "@campbridge/shared";
import { register, login, revokeSessions } from "../services/auth.service";
import { cookieValue } from "../utils/session";
import { getAuthenticatedUser } from "../middleware/auth";
import { requireUser } from "../middleware/role";
import { env } from "../env";
import { authRateLimit } from "../plugins/rate-limit";

function sessionCookie(value: string, maxAgeSeconds: number) {
  const secure = env.nodeEnv === "production" ? "; Secure" : "";
  return `${env.authCookieName}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export const authRoute = new Elysia({ prefix: "/api/auth" }).use(authContext)
  .post(
    "/register",
    async ({ body }) => {
      const input = registerSchema.parse(body);
      return register({ ...input, role: "volunteer" });
    },
    {
      beforeHandle: authRateLimit,
      body: t.Object({
        name: t.String(),
        email: t.String(),
        password: t.String(),
        role: t.Optional(t.Union([t.Literal("volunteer"), t.Literal("team_lead")])),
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
  .get("/me", async ({ cookie }) => {
    const current = await getAuthenticatedUser(cookieValue(cookie?.[env.authCookieName]));
    return { user: current ? { id: current.id, name: current.name, email: current.email, role: current.role } : null };
  });
