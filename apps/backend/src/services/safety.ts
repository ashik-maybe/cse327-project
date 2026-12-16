import { and, count, desc, eq, or } from "drizzle-orm";
import { dbClient } from "../db/client";
import { safetyReports, safetyEvents, users } from "../db/schema";
import { AppError } from "../utils/errors";
import { normalizeNFC, normalizeOptionalNFC } from "../utils/normalize";

type User = { id: string; role: string };
type SafetyStatus = "new" | "acknowledged" | "in_progress" | "needs_follow_up" | "resolved" | "safe";

type SafetyReportRow = typeof safetyReports.$inferSelect;
type SafetyReportView = Omit<SafetyReportRow, "originalDescription" | "storeOriginal"> &
  Partial<Pick<SafetyReportRow, "originalDescription" | "storeOriginal">>;

function toView(record: SafetyReportRow, user: User): SafetyReportView {
  const isLead = user.role === "team_lead";
  if (isLead || !record.storeOriginal || record.createdBy !== user.id) {
    const { originalDescription: _originalDescription, storeOriginal: _storeOriginal, ...view } = record;
    return view;
  }
  return record;
}

async function recordSafetyEvent(input: { safetyReportId: string; actorUserId: string; type: string; message?: string; details?: unknown }) {
  await dbClient.insert(safetyEvents).values({
    safetyReportId: input.safetyReportId,
    actorUserId: input.actorUserId,
    type: input.type,
    message: input.message,
    details: input.details === undefined ? undefined : JSON.stringify(input.details),
  });
}

export async function listSafetyReports(filters: { status?: string; urgency?: string; page?: number; limit?: number }, user: User) {
  const { status, urgency, page = 1, limit = 20 } = filters;
  // Mirror case visibility: volunteers see reports they created or that
  // were assigned to them. Leads still see everything.
  const visibility = user.role === "team_lead"
    ? undefined
    : or(eq(safetyReports.createdBy, user.id), eq(safetyReports.assignedTo, user.id));
  const where = and(
    visibility,
    status ? eq(safetyReports.status, status as SafetyStatus) : undefined,
    urgency ? eq(safetyReports.urgency, urgency as "low" | "medium" | "high" | "critical") : undefined
  );
  const [{ total }] = await dbClient.select({ total: count() }).from(safetyReports).where(where);
  const rows = await dbClient.select().from(safetyReports).where(where).orderBy(desc(safetyReports.createdAt)).limit(limit).offset((page - 1) * limit);
  const items = rows.map((row) => toView(row, user));
  return { items, total: Number(total), page, limit };
}

export async function createSafetyReport(input: typeof safetyReports.$inferInsert, user: User) {
  const clientId = input.clientId?.trim() || undefined;
  if (clientId) {
    const existing = await findSafetyReportByClientId(clientId, user.id);
    if (existing) return toView(existing, user);
  }
  const [record] = await dbClient
    .insert(safetyReports)
    .values({
      ...input,
      anonymizedDescription: normalizeNFC(input.anonymizedDescription),
      originalDescription: normalizeOptionalNFC(input.originalDescription),
      approximateLocation: normalizeOptionalNFC(input.approximateLocation),
      clientId,
      createdBy: user.id,
    })
    .onConflictDoNothing({ target: [safetyReports.createdBy, safetyReports.clientId] })
    .returning();
  const finalRecord = record ?? (clientId ? await findSafetyReportByClientId(clientId, user.id) : null);
  if (!finalRecord) throw new AppError("SAFETY_REPORT_CONFLICT");
  if (record) {
    await recordSafetyEvent({ safetyReportId: record.id, actorUserId: user.id, type: "safety_created", message: "Safety report created" });
  }
  return toView(finalRecord, user);
}

async function findSafetyReportByClientId(clientId: string, userId: string) {
  const [existing] = await dbClient
    .select()
    .from(safetyReports)
    .where(and(eq(safetyReports.clientId, clientId), eq(safetyReports.createdBy, userId)))
    .limit(1);
  return existing ?? null;
}

export async function getSafetyReport(id: string, user: User) {
  const [record] = await dbClient.select().from(safetyReports).where(eq(safetyReports.id, id)).limit(1);
  if (!record) return null;
  if (
    user.role !== "team_lead" &&
    record.createdBy !== user.id &&
    record.assignedTo !== user.id
  ) throw new AppError("FORBIDDEN");
  return toView(record, user);
}

export async function updateSafetyReport(id: string, input: { status?: SafetyStatus; assignedTo?: string | null; needsFollowUp?: boolean; responseChecklist?: Array<{ label: string; done: boolean }> }, user: User) {
  if (user.role !== "team_lead") throw new AppError("FORBIDDEN");
  const [existing] = await dbClient.select().from(safetyReports).where(eq(safetyReports.id, id)).limit(1);
  if (!existing) return null;

  // Mirror case assignment rules: a new assignee must be an existing,
  // active volunteer (typed 400 instead of a raw FK 500 or a dangling id).
  if (input.assignedTo !== undefined && input.assignedTo !== null && input.assignedTo !== existing.assignedTo) {
    const [assignee] = await dbClient
      .select({ role: users.role, isDisabled: users.isDisabled })
      .from(users)
      .where(eq(users.id, input.assignedTo))
      .limit(1);
    if (!assignee || assignee.role !== "volunteer" || assignee.isDisabled) {
      throw new AppError("INVALID_ASSIGNEE");
    }
  }
  const [record] = await dbClient.update(safetyReports).set({
    ...(input.status ? { status: input.status } : {}),
    ...(input.assignedTo !== undefined ? { assignedTo: input.assignedTo } : {}),
    ...(input.needsFollowUp !== undefined ? { needsFollowUp: input.needsFollowUp } : {}),
    ...(input.responseChecklist !== undefined ? { responseChecklist: JSON.stringify(input.responseChecklist) } : {}),
    updatedAt: new Date(),
  }).where(eq(safetyReports.id, id)).returning();
  if (!record) return null;
  if (input.status && input.status !== existing.status) {
    await recordSafetyEvent({ safetyReportId: id, actorUserId: user.id, type: "status_changed", message: `Status changed to ${input.status}`, details: { from: existing.status, to: input.status } });
  }
  if (input.assignedTo !== undefined && input.assignedTo !== existing.assignedTo) {
    await recordSafetyEvent({ safetyReportId: id, actorUserId: user.id, type: input.assignedTo ? "assigned" : "unassigned", message: input.assignedTo ? "Report assigned" : "Report unassigned", details: { assignedTo: input.assignedTo } });
  }
  if (input.needsFollowUp !== undefined && input.needsFollowUp !== existing.needsFollowUp) {
    await recordSafetyEvent({ safetyReportId: id, actorUserId: user.id, type: "follow_up_changed", message: input.needsFollowUp ? "Marked needs follow-up" : "Follow-up cleared" });
  }
  if (input.responseChecklist !== undefined) {
    await recordSafetyEvent({ safetyReportId: id, actorUserId: user.id, type: "checklist_updated", message: "Response checklist updated" });
  }
  return toView(record, user);
}

export async function listSafetyEvents(id: string, user: User) {
  const report = await getSafetyReport(id, user);
  if (!report) return null;
  const rows = await dbClient
    .select({
      id: safetyEvents.id,
      safetyReportId: safetyEvents.safetyReportId,
      actorUserId: safetyEvents.actorUserId,
      actorName: users.name,
      type: safetyEvents.type,
      message: safetyEvents.message,
      details: safetyEvents.details,
      createdAt: safetyEvents.createdAt,
    })
    .from(safetyEvents)
    .leftJoin(users, eq(safetyEvents.actorUserId, users.id))
    .where(eq(safetyEvents.safetyReportId, id))
    .orderBy(desc(safetyEvents.createdAt));
  return rows.map((r) => ({ ...r, details: r.details ? safeJson(r.details) : null }));
}

function safeJson(v: string) { try { return JSON.parse(v); } catch { return v; } }
