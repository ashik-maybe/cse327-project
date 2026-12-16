import { Elysia } from "elysia";
import cookie from "@elysiajs/cookie";
import { dbClient } from "../db/client";
import { users } from "../db/schema";
import { eq } from "drizzle-orm";
import { verifySession, cookieValue } from "../utils/session";
import { env } from "../env";

export type AuthenticatedUser = {
  id: string;
  name: string;
  email: string;
  role: "volunteer" | "team_lead";
  mustResetPassword: boolean;
};

export async function getAuthenticatedUser(cookieValue: string | undefined): Promise<AuthenticatedUser | null> {
  const session = verifySession(cookieValue);
  if (!session) return null;
  const [user] = await dbClient.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user || user.sessionVersion !== session.version) return null;
  if (user.isDisabled) return null;
  return { id: user.id, name: user.name, email: user.email, role: user.role, mustResetPassword: user.mustResetPassword };
}

/** Global derive: every route using this plugin gets a typed `user` context. */
export const authContext = new Elysia()
  .use(cookie())
  .derive({ as: "global" }, async ({ cookie: cookies }) => ({
    user: await getAuthenticatedUser(cookieValue(cookies?.[env.authCookieName])),
  }));

