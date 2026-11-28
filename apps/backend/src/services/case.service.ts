import { dbClient } from "../db/client";
import { cases, caseNotes, users } from "../db/schema";
import { and, count, eq, getTableColumns, ilike, or, desc } from "drizzle-orm";
import type { CreateCaseInput, UpdateCaseInput } from "@campbridge/shared";
import { AppError } from "../utils/errors";

type User = { id: string; role: string };

function accessCondition(user: User, scope?: "mine" | "team") {
  if (user.role === "team_lead") {
    return scope === "mine" ? or(eq(cases.createdBy, user.id), eq(cases.assignedTo, user.id)) : undefined;
  }
  return or(eq(cases.createdBy, user.id), eq(cases.assignedTo, user.id));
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
    page?: number;
    limit?: number;
  },
  user: User
) {
  const { scope, status, urgency, category, assignedTo, createdBy, q, page = 1, limit = 20 } = filters;
  const conditions = [
    accessCondition(user, scope),
    status ? eq(cases.status, status as typeof cases.status.enumValues[number]) : undefined,
    urgency ? eq(cases.urgency, urgency as typeof cases.urgency.enumValues[number]) : undefined,
    category ? eq(cases.category, category as typeof cases.category.enumValues[number]) : undefined,
    assignedTo ? eq(cases.assignedTo, assignedTo) : undefined,
    createdBy ? eq(cases.createdBy, createdBy) : undefined,
    q ? or(ilike(cases.summary, `%${q}%`), ilike(cases.description, `%${q}%`)) : undefined,
  ].filter(Boolean);
  const where = conditions.length ? and(...conditions) : undefined;
  const [{ total }] = await dbClient.select({ total: count() }).from(cases).where(where);
  const items = await dbClient
    .select({ ...getTableColumns(cases), assigneeName: users.name })
    .from(cases)
    .leftJoin(users, eq(cases.assignedTo, users.id))
    .where(where)
    .orderBy(desc(cases.createdAt))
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
  const [caseRecord] = await dbClient
    .insert(cases)
    .values({
      ...input,
      clientId,
      createdBy: userId,
      clientCreatedAt: input.clientCreatedAt ? new Date(input.clientCreatedAt) : undefined,
    })
    .onConflictDoNothing({ target: [cases.createdBy, cases.clientId] })
    .returning();
  if (caseRecord) return { case: caseRecord, created: true };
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
    throw new Error("FORBIDDEN");
  }
  return record;
}

async function assertAssignableVolunteer(userId: string) {
  const [assignee] = await dbClient
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!assignee || assignee.role !== "volunteer") throw new Error("INVALID_ASSIGNEE");
}

export async function updateCase(id: string, input: UpdateCaseInput, user: User) {
  const record = await getCase(id, user);
  if (!record) return null;
  if (user.role !== "team_lead" && record.createdBy !== user.id) throw new Error("FORBIDDEN");
  if (input.assignedTo !== undefined) {
    if (user.role !== "team_lead") throw new Error("FORBIDDEN");
    if (input.assignedTo !== null) await assertAssignableVolunteer(input.assignedTo);
  }
  const [updated] = await dbClient
    .update(cases)
    .set({
      ...input,
      updatedAt: new Date(),
    })
    .where(eq(cases.id, id))
    .returning();
  if (!updated) return null;
  const [assignee] = updated.assignedTo
    ? await dbClient.select({ name: users.name }).from(users).where(eq(users.id, updated.assignedTo)).limit(1)
    : [];
  return { ...updated, assigneeName: assignee?.name ?? null };
}

export async function addCaseNote(caseId: string, user: User, note: string) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  const [noteRecord] = await dbClient.insert(caseNotes).values({ caseId, userId: user.id, note }).returning();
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
