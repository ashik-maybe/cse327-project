import { beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { cases, users } from "../../src/db/schema";
import { hash } from "../../src/utils/password";
import { getDashboardSummary } from "../../src/services/dashboard.service";
import { resetDb, testDb, userId, VOLUNTEER } from "../http/helpers";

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
});
