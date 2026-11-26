import { beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { cases, users } from "../../src/db/schema";
import { hash } from "../../src/utils/password";
import { getDashboardSummary } from "../../src/services/dashboard.service";
import { resetDb, testDb, userId, OTHER, VOLUNTEER } from "../http/helpers";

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
});
