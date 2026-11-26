import { and, count, desc, eq } from "drizzle-orm";
import { dbClient } from "../db/client";
import { safetyReports } from "../db/schema";
import { AppError } from "../utils/errors";

type User = { id: string; role: string };

// Omit the stored original text entirely for team leads (lead sees anonymized only).
// Volunteers keep originalDescription only on their own reports with storeOriginal=true.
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

export async function listSafetyReports(filters: { status?: string; urgency?: string; page?: number; limit?: number }, user: User) {
  const { status, urgency, page = 1, limit = 20 } = filters;
  const visibility = user.role === "team_lead" ? undefined : eq(safetyReports.createdBy, user.id);
  const where = and(
    visibility,
    status ? eq(safetyReports.status, status as typeof safetyReports.status.enumValues[number]) : undefined,
    urgency ? eq(safetyReports.urgency, urgency as typeof safetyReports.urgency.enumValues[number]) : undefined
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
    .values({ ...input, clientId, createdBy: user.id })
    .onConflictDoNothing({ target: [safetyReports.createdBy, safetyReports.clientId] })
    .returning();
  if (record) return toView(record, user);
  const existing = clientId ? await findSafetyReportByClientId(clientId, user.id) : null;
  if (existing) return toView(existing, user);
  throw new AppError("SAFETY_REPORT_CONFLICT");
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
  if (user.role !== "team_lead" && record.createdBy !== user.id) throw new Error("FORBIDDEN");
  return toView(record, user);
}

export async function updateSafetyReportStatus(id: string, status: "new" | "acknowledged" | "resolved", user: User) {
  if (user.role !== "team_lead") throw new Error("FORBIDDEN");
  const [record] = await dbClient.update(safetyReports).set({ status }).where(eq(safetyReports.id, id)).returning();
  return record ? toView(record, user) : null;
}
