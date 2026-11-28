import { dbClient } from "../db/client";
import { users } from "../db/schema";
import { asc, eq } from "drizzle-orm";

export function listVolunteers() {
  return dbClient
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.role, "volunteer"))
    .orderBy(users.name);
}

export function listUsers() {
  return dbClient
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt })
    .from(users)
    .orderBy(asc(users.name));
}

export async function updateUserRole(targetUserId: string, role: "volunteer" | "team_lead") {
  const [updated] = await dbClient
    .update(users)
    .set({ role, updatedAt: new Date() })
    .where(eq(users.id, targetUserId))
    .returning({ id: users.id, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt });
  return updated ?? null;
}
