import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { safetyReports, users } from "../../src/db/schema";
import { call, LEAD, login, OTHER, resetDb, testDb, userId, VOLUNTEER } from "./helpers";

async function insertReport(createdBy: string, storeOriginal: boolean) {
  const [row] = await testDb
    .insert(safetyReports)
    .values({
      createdBy,
      incidentType: "other",
      anonymizedDescription: "Anonymized note",
      originalDescription: "SECRET ORIGINAL",
      storeOriginal,
      urgency: "low",
      status: "new",
    })
    .returning();
  return row;
}

describe("safety report original-text visibility", () => {
  beforeEach(resetDb);

  test("the submitting volunteer keeps their stored original", async () => {
    const report = await insertReport(await userId(VOLUNTEER), true);
    const cookie = await login(VOLUNTEER);
    const detail = await call("GET", `/api/safety/${report.id}`, undefined, cookie);
    expect(detail.status).toBe(200);
    expect(detail.data.originalDescription).toBe("SECRET ORIGINAL");
    expect(detail.data.storeOriginal).toBe(true);
  });

  test("a team lead never receives stored originals", async () => {
    const report = await insertReport(await userId(VOLUNTEER), true);
    const cookie = await login(LEAD);
    const list = await call("GET", "/api/safety", undefined, cookie);
    const detail = await call("GET", `/api/safety/${report.id}`, undefined, cookie);
    expect(list.status).toBe(200);
    expect(detail.status).toBe(200);
    for (const item of list.data.items) {
      expect(item).not.toHaveProperty("originalDescription");
      expect(item).not.toHaveProperty("storeOriginal");
    }
    expect(detail.data).not.toHaveProperty("originalDescription");
    expect(detail.data).not.toHaveProperty("storeOriginal");
  });

  test("another volunteer cannot read the report", async () => {
    const report = await insertReport(await userId(VOLUNTEER), true);
    const cookie = await login(OTHER);
    const detail = await call("GET", `/api/safety/${report.id}`, undefined, cookie);
    expect(detail.status).toBe(403);
    expect(detail.data.error.code).toBe("FORBIDDEN");
  });

  test("an assignee can view a report but never its stored original", async () => {
    const report = await insertReport(await userId(VOLUNTEER), true);
    const leadCookie = await login(LEAD);
    const assigned = await call("PATCH", `/api/safety/${report.id}`, {
      assignedTo: await userId(OTHER),
    }, leadCookie);
    expect(assigned.status).toBe(200);

    const assigneeCookie = await login(OTHER);
    const detail = await call("GET", `/api/safety/${report.id}`, undefined, assigneeCookie);
    expect(detail.status).toBe(200);
    expect(detail.data.id).toBe(report.id);
    expect(detail.data).not.toHaveProperty("originalDescription");
    expect(detail.data).not.toHaveProperty("storeOriginal");

    const list = await call("GET", "/api/safety", undefined, assigneeCookie);
    expect(list.status).toBe(200);
    expect(list.data.items.map((item: { id: string }) => item.id)).toContain(report.id);
    for (const item of list.data.items) {
      expect(item).not.toHaveProperty("originalDescription");
      expect(item).not.toHaveProperty("storeOriginal");
    }

    // Unrelated volunteers (neither creator nor assignee) are still blocked.
    const unrelatedReport = await insertReport(await userId(OTHER), true);
    const forbidden = await call("GET", `/api/safety/${unrelatedReport.id}`, undefined, await login(VOLUNTEER));
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.error.code).toBe("FORBIDDEN");
  });

  test("lead status updates also hide originals and 404 on missing ids", async () => {
    const report = await insertReport(await userId(VOLUNTEER), true);
    const cookie = await login(LEAD);
    const patched = await call("PATCH", `/api/safety/${report.id}`, { status: "acknowledged" }, cookie);
    expect(patched.status).toBe(200);
    expect(patched.data.status).toBe("acknowledged");
    expect(patched.data).not.toHaveProperty("originalDescription");
    const missing = await call("PATCH", "/api/safety/11111111-2222-4333-8444-555555555555", {
      status: "resolved",
    }, cookie);
    expect(missing.status).toBe(404);
  });

  test("lead cannot assign a safety report to an unknown, disabled, or lead user", async () => {
    const report = await insertReport(await userId(VOLUNTEER), false);
    const cookie = await login(LEAD);

    const unknown = await call("PATCH", `/api/safety/${report.id}`, {
      assignedTo: "22222222-3333-4444-5555-666666666666",
    }, cookie);
    expect(unknown.status).toBe(400);
    expect(unknown.data.error.code).toBe("INVALID_ASSIGNEE");

    const leadTarget = await call("PATCH", `/api/safety/${report.id}`, {
      assignedTo: await userId(LEAD),
    }, cookie);
    expect(leadTarget.status).toBe(400);
    expect(leadTarget.data.error.code).toBe("INVALID_ASSIGNEE");

    const otherId = await userId(OTHER);
    await testDb.update(users).set({ isDisabled: true }).where(eq(users.id, otherId));
    const disabled = await call("PATCH", `/api/safety/${report.id}`, { assignedTo: otherId }, cookie);
    expect(disabled.status).toBe(400);
    expect(disabled.data.error.code).toBe("INVALID_ASSIGNEE");

    const valid = await call("PATCH", `/api/safety/${report.id}`, {
      assignedTo: await userId(VOLUNTEER),
    }, cookie);
    expect(valid.status).toBe(200);
    expect(valid.data.assignedTo).toBe(await userId(VOLUNTEER));
  });

  test("replaying a clientId returns the existing safety report", async () => {
    const cookie = await login(VOLUNTEER);
    const payload = {
      clientId: "safety-client-1",
      incidentType: "other",
      anonymizedDescription: "Anonymized",
      urgency: "low",
    };
    const first = await call("POST", "/api/safety", payload, cookie);
    const second = await call("POST", "/api/safety", payload, cookie);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.data.id).toBe(first.data.id);
  });
});
