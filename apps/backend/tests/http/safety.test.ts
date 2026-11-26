import { beforeEach, describe, expect, test } from "bun:test";
import { safetyReports } from "../../src/db/schema";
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
