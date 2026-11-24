import { dbClient } from "../db/client";
import { users } from "../db/schema";
import { eq } from "drizzle-orm";
import { verifySession } from "../utils/session";

export type AuthenticatedUser = {
  id: string;
  name: string;
  email: string;
  role: "volunteer" | "team_lead";
};

export async function getAuthenticatedUser(cookieValue: string | undefined): Promise<AuthenticatedUser | null> {
  const session = verifySession(cookieValue);
  if (!session) return null;
  const [user] = await dbClient.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user || user.sessionVersion !== session.version) return null;
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

