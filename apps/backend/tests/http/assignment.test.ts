import { beforeEach, describe, expect, test } from "bun:test";
import { call, insertCase, LEAD, login, OTHER, resetDb, userId, VOLUNTEER } from "./helpers";

describe("case assignment", () => {
  beforeEach(resetDb);

  test("a lead assigns a case to a volunteer and the assignee sees it", async () => {
    const record = await insertCase(await userId(OTHER), "Assign me");
    const leadCookie = await login(LEAD);

    const updated = await call(
      "PATCH",
      `/api/cases/${record.id}`,
      { assignedTo: await userId(VOLUNTEER) },
      leadCookie
    );
    expect(updated.status).toBe(200);
    expect(updated.data.assignedTo).toBe(await userId(VOLUNTEER));
    expect(updated.data.assigneeName).toBe("Test Volunteer");

    const volunteerCookie = await login(VOLUNTEER);
    const list = await call("GET", "/api/cases", undefined, volunteerCookie);
    expect(list.data.items.map((item: any) => item.id)).toContain(record.id);
  });

  test("a volunteer cannot assign a case", async () => {
    const record = await insertCase(await userId(VOLUNTEER), "Mine");
    const cookie = await login(VOLUNTEER);
    const result = await call("PATCH", `/api/cases/${record.id}`, {
      assignedTo: await userId(OTHER),
    }, cookie);
    expect(result.status).toBe(403);
    expect(result.data.error.code).toBe("FORBIDDEN");
  });

  test("a lead cannot assign to another lead", async () => {
    const record = await insertCase(await userId(VOLUNTEER), "Mine");
    const cookie = await login(LEAD);
    const result = await call("PATCH", `/api/cases/${record.id}`, {
      assignedTo: await userId(LEAD),
    }, cookie);
    expect(result.status).toBe(400);
    expect(result.data.error.code).toBe("INVALID_ASSIGNEE");
  });

  test("updating a missing case returns 404", async () => {
    const cookie = await login(LEAD);
    const result = await call("PATCH", `/api/cases/11111111-2222-4333-8444-555555555555`, {
      status: "resolved",
    }, cookie);
    expect(result.status).toBe(404);
    expect(result.data.error.code).toBe("NOT_FOUND");
  });
});
