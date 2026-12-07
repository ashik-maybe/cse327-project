import { dbClient } from "../db/client";
import { cases, caseNotes, caseEvents, users } from "../db/schema";
import { and, count, eq, getTableColumns, ilike, or, desc, lt, ne, isNotNull } from "drizzle-orm";
import type { CreateCaseInput, UpdateCaseInput } from "@campbridge/shared";
import { AppError } from "../utils/errors";
import { normalizeNFC, normalizeOptionalNFC, normalizeSearchTerm } from "../utils/normalize";

type User = { id: string; role: string };

const STALE_MS = 72 * 60 * 60 * 1000;
const staleSince = () => new Date(Date.now() - STALE_MS);

function accessCondition(user: User, scope?: "mine" | "team") {
  if (user.role === "team_lead") {
    return scope === "mine" ? or(eq(cases.createdBy, user.id), eq(cases.assignedTo, user.id)) : undefined;
  }
  return or(eq(cases.createdBy, user.id), eq(cases.assignedTo, user.id));
}

async function recordCaseEvent(input: {
  caseId: string;
  actorUserId: string;
  type: string;
  message?: string;
  details?: unknown;
}) {
  await dbClient.insert(caseEvents).values({
    caseId: input.caseId,
    actorUserId: input.actorUserId,
    type: input.type,
    message: input.message,
    details: input.details === undefined ? undefined : JSON.stringify(input.details),
  });
}

export async function listCases(
  filters: {
    scope?: "mine" | "team";
    status?: string;
    urgency?: string;
    category?: string;
    assignedTo?: string;
    createdBy?: string;
    q?: string;
    overdue?: boolean;
    stale?: boolean;
    page?: number;
    limit?: number;
  },
  user: User
) {
  const { scope, status, urgency, category, createdBy, overdue, stale, page = 1, limit = 20 } = filters;
  const q = normalizeSearchTerm(filters.q);
  const assignedTo = filters.assignedTo === "me" ? user.id : filters.assignedTo;
  const conditions = [
    accessCondition(user, scope),
    status ? eq(cases.status, status as typeof cases.status.enumValues[number]) : undefined,
    urgency ? eq(cases.urgency, urgency as typeof cases.urgency.enumValues[number]) : undefined,
    category ? eq(cases.category, category as typeof cases.category.enumValues[number]) : undefined,
    assignedTo ? eq(cases.assignedTo, assignedTo) : undefined,
    createdBy ? eq(cases.createdBy, createdBy) : undefined,
    q ? or(ilike(cases.summary, `%${q}%`), ilike(cases.description, `%${q}%`)) : undefined,
    overdue ? and(isNotNull(cases.nextContactAt), lt(cases.nextContactAt, new Date()), ne(cases.status, "resolved")) : undefined,
    stale ? and(lt(cases.updatedAt, staleSince()), ne(cases.status, "resolved")) : undefined,
  ].filter(Boolean);
  const where = conditions.length ? and(...conditions) : undefined;
  const [{ total }] = await dbClient.select({ total: count() }).from(cases).where(where);
  const items = await dbClient
    .select({ ...getTableColumns(cases), assigneeName: users.name })
    .from(cases)
    .leftJoin(users, eq(cases.assignedTo, users.id))
    .where(where)
    .orderBy(desc(cases.updatedAt))
    .limit(limit)
    .offset((page - 1) * limit);
  return { items, total: Number(total), page, limit };
}

export async function createCase(input: CreateCaseInput, userId: string) {
  const clientId = input.clientId?.trim() || undefined;
  if (clientId) {
    const existing = await findCaseByClientId(clientId, userId);
    if (existing) return { case: existing, created: false };
  }
  const values = {
    ...input,
    summary: normalizeNFC(input.summary),
    description: normalizeOptionalNFC(input.description),
    locationName: normalizeOptionalNFC(input.locationName),
    nextContact: normalizeOptionalNFC(input.nextContact),
    contactValue: normalizeOptionalNFC(input.contactValue),
    clientId,
    createdBy: userId,
    nextContactAt: input.nextContactAt ? new Date(input.nextContactAt) : undefined,
    clientCreatedAt: input.clientCreatedAt ? new Date(input.clientCreatedAt) : undefined,
  };
  const [caseRecord] = await dbClient
    .insert(cases)
    .values(values)
    .onConflictDoNothing({ target: [cases.createdBy, cases.clientId] })
    .returning();
  if (caseRecord) {
    await recordCaseEvent({
      caseId: caseRecord.id,
      actorUserId: userId,
      type: "case_created",
      message: "Case created",
      details: { status: caseRecord.status, urgency: caseRecord.urgency, category: caseRecord.category },
    });
    return { case: caseRecord, created: true };
  }
  // Another request won the race; return the row it inserted.
  const existing = clientId ? await findCaseByClientId(clientId, userId) : null;
  if (!existing) throw new AppError("CASE_CONFLICT");
  return { case: existing, created: false };
}

async function findCaseByClientId(clientId: string, userId: string) {
  const [existing] = await dbClient
    .select()
    .from(cases)
    .where(and(eq(cases.clientId, clientId), eq(cases.createdBy, userId)))
    .limit(1);
  return existing ?? null;
}

export async function getCase(id: string, user: User) {
  const [record] = await dbClient
    .select({ ...getTableColumns(cases), assigneeName: users.name })
    .from(cases)
    .leftJoin(users, eq(cases.assignedTo, users.id))
    .where(eq(cases.id, id))
    .limit(1);
  if (!record) return null;
  if (user.role !== "team_lead" && record.createdBy !== user.id && record.assignedTo !== user.id) {
    throw new AppError("FORBIDDEN");
  }
  return record;
}

async function assertAssignableVolunteer(userId: string) {
  const [assignee] = await dbClient
    .select({ id: users.id, role: users.role, name: users.name, isDisabled: users.isDisabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!assignee || assignee.role !== "volunteer" || assignee.isDisabled) throw new AppError("INVALID_ASSIGNEE");
  return assignee;
}

function diffCaseChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  const keys = ["summary", "description", "category", "urgency", "status", "locationName", "nextContact", "nextContactAt", "contactChannel", "contactValue", "contactConsent", "assignedTo"] as const;
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of keys) {
    const b = before[key] instanceof Date ? (before[key] as Date).toISOString() : (before[key] ?? null);
    const a = after[key] instanceof Date ? (after[key] as Date).toISOString() : (after[key] ?? null);
    if (b !== a) changes[key] = { from: b, to: a };
  }
  return changes;
}

export async function updateCase(id: string, input: UpdateCaseInput, user: User) {
  const record = await getCase(id, user);
  if (!record) return null;
  if (user.role !== "team_lead" && record.createdBy !== user.id) throw new AppError("FORBIDDEN");
  let assigneeName: string | null | undefined;
  if (input.assignedTo !== undefined) {
    if (user.role !== "team_lead") throw new AppError("FORBIDDEN");
    if (input.assignedTo !== null) {
      const assignee = await assertAssignableVolunteer(input.assignedTo);
      assigneeName = assignee.name;
    } else {
      assigneeName = null;
    }
  }
  const normalizedInput: UpdateCaseInput = {
    ...input,
    ...(input.summary !== undefined ? { summary: normalizeNFC(input.summary) } : {}),
    ...(input.description !== undefined ? { description: normalizeOptionalNFC(input.description) } : {}),
    ...(input.locationName !== undefined ? { locationName: normalizeOptionalNFC(input.locationName) } : {}),
    ...(input.nextContact !== undefined ? { nextContact: normalizeOptionalNFC(input.nextContact) } : {}),
    ...(input.contactValue !== undefined ? { contactValue: normalizeOptionalNFC(input.contactValue) } : {}),
  };
  const [updated] = await dbClient
    .update(cases)
    .set({
      ...normalizedInput,
      nextContactAt:
        normalizedInput.nextContactAt === undefined
          ? undefined
          : normalizedInput.nextContactAt === null
            ? null
            : new Date(normalizedInput.nextContactAt),
      updatedAt: new Date(),
    })
    .where(eq(cases.id, id))
    .returning();
  if (!updated) return null;

  const changes = diffCaseChanges(record as unknown as Record<string, unknown>, updated as unknown as Record<string, unknown>);
  if (changes.status) {
    await recordCaseEvent({
      caseId: id,
      actorUserId: user.id,
      type: "status_changed",
      message: `Status changed to ${String(updated.status)}`,
      details: { from: changes.status.from, to: changes.status.to },
    });
  }
  if (Object.prototype.hasOwnProperty.call(changes, "assignedTo")) {
    await recordCaseEvent({
      caseId: id,
      actorUserId: user.id,
      type: updated.assignedTo ? "case_assigned" : "case_unassigned",
      message: updated.assignedTo ? `Assigned to ${assigneeName ?? "volunteer"}` : "Case unassigned",
      details: { from: changes.assignedTo?.from ?? null, to: changes.assignedTo?.to ?? null, assigneeName: assigneeName ?? null },
    });
  }
  const contactKeys = ["nextContact", "nextContactAt", "contactChannel", "contactValue", "contactConsent"] as const;
  const contactChanges = Object.fromEntries(contactKeys.filter((k) => changes[k]).map((k) => [k, changes[k]]));
  if (Object.keys(contactChanges).length > 0) {
    await recordCaseEvent({
      caseId: id,
      actorUserId: user.id,
      type: "contact_updated",
      message: "Contact plan updated",
      details: contactChanges,
    });
  }
  const ignored = new Set(["status", "assignedTo", ...contactKeys]);
  const fieldChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => !ignored.has(k as never)));
  if (Object.keys(fieldChanges).length > 0) {
    await recordCaseEvent({
      caseId: id,
      actorUserId: user.id,
      type: "case_updated",
      message: "Case details updated",
      details: fieldChanges,
    });
  }

  const [assignee] = updated.assignedTo
    ? await dbClient.select({ name: users.name }).from(users).where(eq(users.id, updated.assignedTo)).limit(1)
    : [];
  return { ...updated, assigneeName: assignee?.name ?? null };
}

export async function markCaseContacted(id: string, user: User) {
  const record = await getCase(id, user);
  if (!record) return null;
  const now = new Date();
  const [updated] = await dbClient
    .update(cases)
    .set({
      lastContactedAt: now,
      nextContactAt: null,
      updatedAt: now,
    })
    .where(eq(cases.id, id))
    .returning();
  if (!updated) return null;
  await recordCaseEvent({
    caseId: id,
    actorUserId: user.id,
    type: "contact_marked",
    message: "Marked as contacted",
    details: { lastContactedAt: now.toISOString(), clearedNextContactAt: record.nextContactAt?.toISOString() ?? null },
  });
  const [assignee] = updated.assignedTo
    ? await dbClient.select({ name: users.name }).from(users).where(eq(users.id, updated.assignedTo)).limit(1)
    : [];
  return { ...updated, assigneeName: assignee?.name ?? null };
}

export async function addCaseNote(caseId: string, user: User, note: string) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  const [noteRecord] = await dbClient.insert(caseNotes).values({ caseId, userId: user.id, note }).returning();
  await recordCaseEvent({
    caseId,
    actorUserId: user.id,
    type: "note_added",
    message: "Note added",
    details: { noteId: noteRecord?.id ?? null },
  });
  return noteRecord;
}

export async function listCaseNotes(caseId: string, user: User) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  return dbClient
    .select({ note: caseNotes.note, createdAt: caseNotes.createdAt, userName: users.name, userId: caseNotes.userId })
    .from(caseNotes)
    .leftJoin(users, eq(caseNotes.userId, users.id))
    .where(eq(caseNotes.caseId, caseId))
    .orderBy(desc(caseNotes.createdAt));
}

export async function listCaseTimeline(caseId: string, user: User) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  const rows = await dbClient
    .select({
      id: caseEvents.id,
      caseId: caseEvents.caseId,
      actorUserId: caseEvents.actorUserId,
      actorName: users.name,
      type: caseEvents.type,
      message: caseEvents.message,
      details: caseEvents.details,
      createdAt: caseEvents.createdAt,
    })
    .from(caseEvents)
    .leftJoin(users, eq(caseEvents.actorUserId, users.id))
    .where(eq(caseEvents.caseId, caseId))
    .orderBy(desc(caseEvents.createdAt));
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

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function summaryTokens(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length >= 3)
    .slice(0, 24);
}

function summaryLooksSimilar(a: string, b: string): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 12 && (na.includes(nb) || nb.includes(na))) return true;
  const ta = new Set(summaryTokens(a));
  const tb = new Set(summaryTokens(b));
  if (ta.size === 0 || tb.size === 0) return false;
  let overlap = 0;
  for (const token of ta) if (tb.has(token)) overlap++;
  const ratio = overlap / Math.min(ta.size, tb.size);
  return overlap >= 3 && ratio >= 0.6;
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function findPossibleDuplicateCases(
  input: { summary?: string; contactValue?: string; latitude?: number; longitude?: number },
  user: User,
) {
  const summary = input.summary?.trim() ?? "";
  const contactValue = input.contactValue?.trim() ?? "";
  const hasCoords = typeof input.latitude === "number" && typeof input.longitude === "number";
  if (!summary && !contactValue && !hasCoords) return { items: [] };

  // Lightweight recent-window check scoped to the same creator.
  const recent = await dbClient
    .select({
      id: cases.id,
      summary: cases.summary,
      category: cases.category,
      urgency: cases.urgency,
      status: cases.status,
      locationName: cases.locationName,
      latitude: cases.latitude,
      longitude: cases.longitude,
      contactValue: cases.contactValue,
      nextContact: cases.nextContact,
      nextContactAt: cases.nextContactAt,
      createdAt: cases.createdAt,
    })
    .from(cases)
    .where(eq(cases.createdBy, user.id))
    .orderBy(desc(cases.createdAt))
    .limit(30);

  const normalizedContact = normalizeText(contactValue);
  const items = recent.filter((candidate) => {
    if (normalizedContact && normalizeText(candidate.contactValue ?? "") === normalizedContact) return true;
    if (hasCoords && typeof candidate.latitude === "number" && typeof candidate.longitude === "number") {
      if (distanceMeters(input.latitude!, input.longitude!, candidate.latitude, candidate.longitude) <= 200) return true;
    }
    if (summary && summaryLooksSimilar(summary, candidate.summary)) return true;
    return false;
  }).slice(0, 5);

  return { items };
}

export const CASE_EXPORT_LIMIT = 5000;

function csvEscape(value: unknown) {
  let s = value == null ? "" : String(value);
  // Neutralize spreadsheet formula injection for text cells: a leading
  // =, +, -, @ (or tab/CR) would be executed as a formula by Excel/Sheets.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export type CaseExportMode = "redacted" | "full";

export async function exportCasesCsv(
  filters: {
    scope?: "mine" | "team";
    status?: string;
    urgency?: string;
    category?: string;
    assignedTo?: string;
    createdBy?: string;
    q?: string;
    overdue?: boolean;
    stale?: boolean;
  },
  user: User,
  mode: CaseExportMode = "redacted",
) {
  if (mode === "full" && user.role !== "team_lead") throw new AppError("FORBIDDEN");

  const { scope, status, urgency, category, createdBy, overdue, stale } = filters;
  const q = normalizeSearchTerm(filters.q);
  const assignedToResolved = filters.assignedTo === "me" ? user.id : filters.assignedTo;
  const where = and(
    accessCondition(user, scope),
    status ? eq(cases.status, status as any) : undefined,
    urgency ? eq(cases.urgency, urgency as any) : undefined,
    category ? eq(cases.category, category as any) : undefined,
    assignedToResolved ? eq(cases.assignedTo, assignedToResolved) : undefined,
    createdBy ? eq(cases.createdBy, createdBy) : undefined,
    overdue ? and(isNotNull(cases.nextContactAt), lt(cases.nextContactAt, new Date()), ne(cases.status, "resolved")) : undefined,
    stale ? and(lt(cases.updatedAt, staleSince()), ne(cases.status, "resolved")) : undefined,
    q ? or(ilike(cases.summary, `%${q}%`), ilike(cases.description, `%${q}%`)) : undefined
  );
  // Fetch one extra row so truncation past CASE_EXPORT_LIMIT is detected
  // and reported instead of silently producing an incomplete export.
  const fetched = await dbClient
    .select({
      ...getTableColumns(cases),
      assigneeName: users.name,
    })
    .from(cases)
    .leftJoin(users, eq(cases.assignedTo, users.id))
    .where(where)
    .orderBy(desc(cases.updatedAt))
    .limit(CASE_EXPORT_LIMIT + 1);
  const truncated = fetched.length > CASE_EXPORT_LIMIT;
  const rows = truncated ? fetched.slice(0, CASE_EXPORT_LIMIT) : fetched;

  // Redacted export is PII-safe: no free text/contact/location-precise
  // fields and no person names (assigneeName is full-mode only).
  const header =
    mode === "full"
      ? ["id", "summary", "description", "category", "urgency", "status", "locationName", "latitude", "longitude", "nextContact", "nextContactAt", "lastContactedAt", "contactChannel", "contactValue", "contactConsent", "assigneeName", "assignedTo", "createdBy", "createdAt", "updatedAt", "source", "aiAssisted"]
      : ["id", "category", "urgency", "status", "assignedTo", "createdBy", "createdAt", "updatedAt", "source", "aiAssisted"];

  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(header.map((key) => csvEscape((row as Record<string, unknown>)[key])).join(","));
  }
  return { csv: lines.join("\n") + "\n", count: rows.length, truncated, mode };
}
