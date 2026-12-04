import { beforeEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { caseAttachments, cases, users } from "../../src/db/schema";
import { hash } from "../../src/utils/password";
import { getDashboardSummary } from "../../src/services/dashboard.service";
import { CASE_EXPORT_LIMIT, exportCasesCsv } from "../../src/services/case.service";
import { createCaseAttachments, MAX_ATTACHMENTS_PER_CASE } from "../../src/services/case-attachments.service";
import { resetDb, testDb, userId, LEAD, OTHER, VOLUNTEER } from "../http/helpers";

describe("database migrations and constraints", () => {
  beforeEach(resetDb);

  test("migrated tables exist and default session version is zero", async () => {
    const id = await userId(VOLUNTEER);
    const [row] = await testDb.select({ version: users.sessionVersion }).from(users).where(sql`${users.id} = ${id}`);
    expect(row.version).toBe(0);

    const [table] = await testDb.execute(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'rate_limits'`
    ) as any[];
    expect(table).toBeDefined();
  });

  test("user emails are unique", async () => {
    let rejected = false;
    try {
      await testDb.insert(users).values({
        name: "Duplicate",
        email: VOLUNTEER,
        passwordHash: await hash("pass1234"),
        role: "volunteer",
      });
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });

  test("cases dedupe on (created_by, client_id)", async () => {
    const createdBy = await userId(VOLUNTEER);
    const values = {
      createdBy,
      clientId: "db-unique-client",
      summary: "Case",
      category: "other" as const,
      urgency: "low" as const,
      status: "new" as const,
    };
    await testDb.insert(cases).values(values);
    let rejected = false;
    try {
      await testDb.insert(cases).values(values);
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });

  test("the seeded three role fixtures are isolated in the test database", async () => {
    const rows = await testDb.select({ email: users.email }).from(users);
    expect(rows.map((row) => row.email).sort()).toEqual([
      "l@test.local",
      "v2@test.local",
      "v@test.local",
    ]);
  });

  test("dashboard summary applies stale/urgent/recent rules", async () => {
    const volunteerId = await userId(VOLUNTEER);
    const otherId = await userId(OTHER);
    const now = Date.now();
    const hours = (n: number) => new Date(now - n * 60 * 60 * 1000);
    const days = (n: number) => new Date(now - n * 24 * 60 * 60 * 1000);

    await testDb.insert(cases).values([
      // urgent: high+critical unresolved count; resolved high does not
      { createdBy: volunteerId, summary: "high-open", category: "other", urgency: "high", status: "new", createdAt: days(1), updatedAt: days(1) },
      { createdBy: volunteerId, summary: "critical-open", category: "other", urgency: "critical", status: "in_progress", createdAt: days(1), updatedAt: days(1) },
      { createdBy: volunteerId, summary: "high-resolved", category: "other", urgency: "high", status: "resolved", createdAt: days(1), updatedAt: days(1) },
      { createdBy: volunteerId, summary: "medium-open", category: "other", urgency: "medium", status: "new", createdAt: days(1), updatedAt: days(1) },
      // stale: updatedAt older than 72h and unresolved counts; resolved/fresh-updated do not
      { createdBy: volunteerId, summary: "stale-old-update", category: "other", urgency: "low", status: "new", createdAt: days(10), updatedAt: hours(73) },
      { createdBy: volunteerId, summary: "stale-resolved", category: "other", urgency: "low", status: "resolved", createdAt: days(10), updatedAt: hours(80) },
      { createdBy: volunteerId, summary: "fresh-update", category: "other", urgency: "low", status: "new", createdAt: days(10), updatedAt: hours(10) },
      // recent window (7d) is based on createdAt
      { createdBy: volunteerId, summary: "recent-created", category: "other", urgency: "low", status: "new", createdAt: days(2), updatedAt: days(2) },
      { createdBy: volunteerId, summary: "old-created", category: "other", urgency: "low", status: "new", createdAt: days(8), updatedAt: days(1) },
      // not visible to volunteer (created by other, not assigned)
      { createdBy: otherId, summary: "other-user", category: "other", urgency: "critical", status: "new", createdAt: days(1), updatedAt: hours(100) },
    ]);

    const summary = await getDashboardSummary({ id: volunteerId, role: "volunteer" });
    expect(summary.role).toBe("volunteer");
    expect(summary.highUrgencyCount).toBe(2);
    expect(summary.staleCaseCount).toBe(1);
    expect(summary.recentCaseCount).toBe(5);
  });

  test("team lead assignedToMeCount counts all assigned, unresolved separately", async () => {
    const leadId = await userId(LEAD);
    const volunteerId = await userId(VOLUNTEER);
    await testDb.insert(cases).values([
      { createdBy: volunteerId, assignedTo: leadId, summary: "lead-open", category: "other", urgency: "low", status: "new" },
      { createdBy: volunteerId, assignedTo: leadId, summary: "lead-done", category: "other", urgency: "low", status: "resolved" },
      { createdBy: volunteerId, assignedTo: volunteerId, summary: "vol-open", category: "other", urgency: "low", status: "new" },
    ]);

    const summary = await getDashboardSummary({ id: leadId, role: "team_lead" });
    expect(summary.role).toBe("team_lead");
    expect(summary.assignedToMeCount).toBe(2);
    expect(summary.assignedToMeUnresolvedCount).toBe(1);
  });

  test("case export reports truncation past the cap and redacted mode has no assignee names", async () => {
    const leadId = await userId(LEAD);
    const rows = Array.from({ length: CASE_EXPORT_LIMIT + 5 }, (_, i) => ({
      createdBy: leadId,
      summary: `bulk-${i}`,
      category: "other" as const,
      urgency: "low" as const,
      status: "new" as const,
    }));
    await testDb.insert(cases).values(rows);

    const result = await exportCasesCsv({}, { id: leadId, role: "team_lead" }, "redacted");
    expect(result.truncated).toBe(true);
    expect(result.count).toBe(CASE_EXPORT_LIMIT);
    const lines = result.csv.trimEnd().split("\n");
    expect(lines.length).toBe(CASE_EXPORT_LIMIT + 1);
    expect(lines[0]).not.toContain("assigneeName");
  });

  test("full case export neutralizes spreadsheet formula prefixes in text fields", async () => {
    const leadId = await userId(LEAD);
    await testDb.insert(cases).values({
      createdBy: leadId,
      summary: "=2+2+cmd",
      description: "@SUM(A1)",
      category: "other",
      urgency: "low",
      status: "new",
    });

    const result = await exportCasesCsv({}, { id: leadId, role: "team_lead" }, "full");
    expect(result.truncated).toBe(false);
    expect(result.csv).toContain("'=2+2+cmd");
    expect(result.csv).toContain("'@SUM(A1)");
  });

  test("concurrent attachment batches cannot exceed the per-case cap", async () => {
    const volunteerId = await userId(VOLUNTEER);
    const [caseRow] = await testDb.insert(cases).values({
      createdBy: volunteerId,
      summary: "attachment-race",
      category: "other",
      urgency: "low",
      status: "new",
    }).returning();
    const uploadsDir = path.resolve(import.meta.dir, "../../data/uploads/case-attachments", caseRow.id);

    try {
      const files = () => Array.from({ length: 12 }, (_, i) => {
        const bytes = new TextEncoder().encode(`file-${i}`);
        return {
          name: `race-${i}.txt`,
          type: "text/plain",
          size: bytes.byteLength,
          arrayBuffer: async () => bytes.buffer,
        };
      });
      const user = { id: volunteerId, role: "volunteer" };
      const results = await Promise.allSettled([
        createCaseAttachments(caseRow.id, user, files()),
        createCaseAttachments(caseRow.id, user, files()),
      ]);

      const rejected = results.filter((result) => result.status === "rejected") as PromiseRejectedResult[];
      expect(rejected).toHaveLength(1);
      expect((rejected[0].reason as { code?: string }).code).toBe("ATTACHMENT_TOO_MANY");
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);

      const rows = await testDb.select({ id: caseAttachments.id }).from(caseAttachments)
        .where(eq(caseAttachments.caseId, caseRow.id));
      expect(rows.length).toBeLessThanOrEqual(MAX_ATTACHMENTS_PER_CASE);
      expect(rows.length).toBe(12);
    } finally {
      await testDb.delete(caseAttachments).where(eq(caseAttachments.caseId, caseRow.id));
      await rm(uploadsDir, { recursive: true, force: true });
    }
  });
});
