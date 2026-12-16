import { dbClient } from "../db/client";
import { auditLogs, users } from "../db/schema";
import { desc, eq } from "drizzle-orm";

export async function writeAuditLog(input: {
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  details?: unknown;
}) {
  await dbClient.insert(auditLogs).values({
    actorUserId: input.actorUserId ?? null,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    details: input.details === undefined ? null : JSON.stringify(input.details),
  });
}

export async function listAuditLogs(limit = 100) {
  const rows = await dbClient
    .select({
      id: auditLogs.id,
      actorUserId: auditLogs.actorUserId,
      actorName: users.name,
      actorEmail: users.email,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      details: auditLogs.details,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorUserId, users.id))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    details: row.details ? safeParseJson(row.details) : null,
  }));
}

function safeParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
