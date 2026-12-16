import { dbClient } from "../db/client";
import { users } from "../db/schema";
import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import { compare, hash } from "../utils/password";
import { AppError } from "../utils/errors";

export function listVolunteers() {
  return dbClient
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.role, "volunteer"), eq(users.isDisabled, false)))
    .orderBy(users.name);
}

export function listUsers() {
  return dbClient
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isDisabled: users.isDisabled,
      mustResetPassword: users.mustResetPassword,
      sessionVersion: users.sessionVersion,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.name));
}

type ManagedUserRow = { id: string; role: string; isDisabled: boolean };

// Serializes role/disable mutations so the last-team-lead check and its
// update are atomic: without this, two concurrent demotions of the last
// two team leads could both pass the count check and leave zero leads.
// The advisory lock is transaction-scoped (released on commit/rollback).
async function lockUserAdminMutation(tx: any) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(918273645)`);
}

async function assertNotLastActiveTeamLeadTx(tx: any, target: ManagedUserRow) {
  if (target.role !== "team_lead" || target.isDisabled) return;
  const [{ total }] = await tx
    .select({ total: count() })
    .from(users)
    .where(and(eq(users.role, "team_lead"), eq(users.isDisabled, false), ne(users.id, target.id)));
  if (Number(total) === 0) throw new AppError("LAST_TEAM_LEAD");
}

const managedUserReturning = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  isDisabled: users.isDisabled,
  mustResetPassword: users.mustResetPassword,
  sessionVersion: users.sessionVersion,
  createdAt: users.createdAt,
};

export async function updateUserRole(targetUserId: string, role: "volunteer" | "team_lead") {
  return dbClient.transaction(async (tx) => {
    await lockUserAdminMutation(tx);
    const [target] = await tx.select({ id: users.id, role: users.role, isDisabled: users.isDisabled }).from(users).where(eq(users.id, targetUserId)).limit(1);
    if (!target) throw new AppError("NOT_FOUND");
    if (role !== "team_lead") await assertNotLastActiveTeamLeadTx(tx, target);
    const [updated] = await tx
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, targetUserId))
      .returning(managedUserReturning);
    return updated ?? null;
  });
}

export async function setUserDisabled(targetUserId: string, disabled: boolean) {
  return dbClient.transaction(async (tx) => {
    await lockUserAdminMutation(tx);
    const [target] = await tx.select({ id: users.id, role: users.role, isDisabled: users.isDisabled }).from(users).where(eq(users.id, targetUserId)).limit(1);
    if (!target) throw new AppError("NOT_FOUND");
    if (disabled) await assertNotLastActiveTeamLeadTx(tx, target);
    const [updated] = await tx
      .update(users)
      .set({
        isDisabled: disabled,
        sessionVersion: disabled ? sql`${users.sessionVersion} + 1` : users.sessionVersion,
        updatedAt: new Date(),
      })
      .where(eq(users.id, targetUserId))
      .returning(managedUserReturning);
    return updated ?? null;
  });
}

export async function adminSetTemporaryPassword(targetUserId: string, password: string) {
  const [updated] = await dbClient
    .update(users)
    .set({
      passwordHash: await hash(password),
      mustResetPassword: true,
      passwordResetAt: new Date(),
      sessionVersion: sql`${users.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, targetUserId))
    .returning({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isDisabled: users.isDisabled,
      mustResetPassword: users.mustResetPassword,
      sessionVersion: users.sessionVersion,
      createdAt: users.createdAt,
    });
  return updated ?? null;
}

export async function revokeUserSessions(targetUserId: string) {
  const [updated] = await dbClient
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(users.id, targetUserId))
    .returning({ id: users.id, sessionVersion: users.sessionVersion });
  return updated ?? null;
}

export async function revokeAllUserSessions() {
  const rows = await dbClient
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .returning({ id: users.id });
  return { count: rows.length };
}

/**
 * Self-service password change/reset.
 *
 * - Voluntary change (account has a password and no forced reset pending)
 *   requires the current password.
 * - Forced reset (`mustResetPassword`) and first-password setup for
 *   OAuth-created accounts (no password hash yet) do not.
 * - Always bumps `sessionVersion`, revoking every other existing session;
 *   the caller must reissue a fresh session cookie for the current client.
 */
export async function resetOwnPassword(
  userId: string,
  input: { password: string; currentPassword?: string },
) {
  const [row] = await dbClient.select({ passwordHash: users.passwordHash, mustResetPassword: users.mustResetPassword }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row) return null;

  const requireCurrent = Boolean(row.passwordHash) && !row.mustResetPassword;
  if (requireCurrent && (!input.currentPassword || !(await compare(input.currentPassword, row.passwordHash as string)))) {
    throw new AppError("INVALID_CREDENTIALS");
  }

  const [updated] = await dbClient
    .update(users)
    .set({
      passwordHash: await hash(input.password),
      mustResetPassword: false,
      passwordResetAt: new Date(),
      sessionVersion: sql`${users.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning({ id: users.id, mustResetPassword: users.mustResetPassword, sessionVersion: users.sessionVersion });
  return updated ?? null;
}
