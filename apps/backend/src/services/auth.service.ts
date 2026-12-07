import { dbClient } from "../db/client";
import { users } from "../db/schema";
import { eq, sql } from "drizzle-orm";
import { createSession } from "../utils/session";
import { compare, hash } from "../utils/password";
import { AppError } from "../utils/errors";
import { normalizeNFC } from "../utils/normalize";

export { hash, compare };

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

export const register = async (body: {
  name: string;
  email: string;
  password: string;
  role?: "volunteer" | "team_lead";
}) => {
  const email = normalizeEmail(body.email);
  try {
    const [existing] = await dbClient
      .select({ id: users.id })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email))
      .limit(1);
    if (existing) throw new AppError("EMAIL_ALREADY_EXISTS");

    const [user] = await dbClient
      .insert(users)
      .values({
        name: normalizeNFC(body.name),
        email,
        passwordHash: await hash(body.password),
        role: body.role ?? "volunteer",
      })
      .returning();
    return { user: { id: user.id, name: user.name, email: user.email, role: user.role } };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueViolation(error)) throw new AppError("EMAIL_ALREADY_EXISTS");
    throw error;
  }
};

export const login = async (email: string, password: string) => {
  const normalizedEmail = normalizeEmail(email);
  const [row] = await dbClient
    .select()
    .from(users)
    .where(eq(sql`lower(${users.email})`, normalizedEmail))
    .limit(1);
  if (!row || !row.passwordHash || !(await compare(password, row.passwordHash))) {
    throw new AppError("INVALID_CREDENTIALS");
  }
  if (row.isDisabled) throw new AppError("ACCOUNT_DISABLED");
  return {
    session: createSession(row.id, row.sessionVersion),
    user: { id: row.id, name: row.name, email: row.email, role: row.role, mustResetPassword: row.mustResetPassword },
  };
};

export const revokeSessions = async (userId: string) => {
  await dbClient
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(users.id, userId));
};

export const me = async (userId: string | undefined) => {
  if (!userId) return null;
  const [row] = await dbClient.select().from(users).where(eq(users.id, userId));
  if (!row || row.isDisabled) return null;
  return { id: row.id, name: row.name, email: row.email, role: row.role, mustResetPassword: row.mustResetPassword };
};
