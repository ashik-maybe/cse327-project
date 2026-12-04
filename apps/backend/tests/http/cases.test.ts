import { beforeEach, describe, expect, test } from "bun:test";
import { call, insertCase, LEAD, login, OTHER, resetDb, testDb, userId, VOLUNTEER } from "./helpers";
import { cases } from "../../src/db/schema";

describe("case visibility and idempotent creation", () => {
  beforeEach(resetDb);

  test("a volunteer sees only cases they created or were assigned", async () => {
    const mine = await insertCase(await userId(VOLUNTEER), "Mine");
    await insertCase(await userId(OTHER), "Theirs");
    const cookie = await login(VOLUNTEER);

    const list = await call("GET", "/api/cases", undefined, cookie);
    expect(list.status).toBe(200);
    expect(list.data.items).toHaveLength(1);
    expect(list.data.items[0].id).toBe(mine.id);
    expect(list.data.total).toBe(1);
  });

  test("a volunteer cannot read another volunteer's case", async () => {
    const otherCase = await insertCase(await userId(OTHER), "Theirs");
    const cookie = await login(VOLUNTEER);
    const detail = await call("GET", `/api/cases/${otherCase.id}`, undefined, cookie);
    expect(detail.status).toBe(403);
    expect(detail.data.error.code).toBe("FORBIDDEN");
  });

  test("a team lead sees every case", async () => {
    await insertCase(await userId(VOLUNTEER), "Mine");
    await insertCase(await userId(OTHER), "Theirs");
    const cookie = await login(LEAD);
    const list = await call("GET", "/api/cases?scope=team", undefined, cookie);
    expect(list.status).toBe(200);
    expect(list.data.total).toBe(2);
  });

  test("replaying a clientId returns the existing case", async () => {
    const cookie = await login(VOLUNTEER);
    const payload = {
      clientId: "http-test-client-1",
      summary: "Idempotent case",
      category: "other",
      urgency: "low",
    };
    const first = await call("POST", "/api/cases", payload, cookie);
    const second = await call("POST", "/api/cases", payload, cookie);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.data.created).toBe(true);
    expect(second.data.created).toBe(false);
    expect(second.data.case.id).toBe(first.data.case.id);
  });

  test("overdue=false and stale=false do not enable their filters", async () => {
    const volunteerId = await userId(VOLUNTEER);
    const now = Date.now();
    const [overdueStale] = await testDb
      .insert(cases)
      .values({
        createdBy: volunteerId,
        summary: "Overdue and stale",
        category: "other",
        urgency: "low",
        status: "new",
        nextContactAt: new Date(now - 60 * 60 * 1000),
        updatedAt: new Date(now - 100 * 60 * 60 * 1000),
      })
      .returning();
    await testDb.insert(cases).values({
      createdBy: volunteerId,
      summary: "Fresh",
      category: "other",
      urgency: "low",
      status: "new",
    });

    const cookie = await login(VOLUNTEER);

    const unfiltered = await call("GET", "/api/cases?overdue=false&stale=false", undefined, cookie);
    expect(unfiltered.status).toBe(200);
    expect(unfiltered.data.total).toBe(2);

    const overdueOnly = await call("GET", "/api/cases?overdue=true", undefined, cookie);
    expect(overdueOnly.status).toBe(200);
    expect(overdueOnly.data.total).toBe(1);
    expect(overdueOnly.data.items[0].id).toBe(overdueStale.id);

    const staleOnly = await call("GET", "/api/cases?stale=true", undefined, cookie);
    expect(staleOnly.status).toBe(200);
    expect(staleOnly.data.total).toBe(1);
    expect(staleOnly.data.items[0].id).toBe(overdueStale.id);
  });
});
