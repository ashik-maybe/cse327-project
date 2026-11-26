import { beforeEach, describe, expect, test } from "bun:test";
import { call, LEAD, login, resetDb, VOLUNTEER } from "./helpers";

const point = {
  name: "Test Health Post",
  category: "health_post",
  latitude: 21.2,
  longitude: 92.1,
};

describe("service point role enforcement", () => {
  beforeEach(resetDb);

  test("a volunteer cannot create, update or delete service points", async () => {
    const cookie = await login(VOLUNTEER);
    const created = await call("POST", "/api/service-points", point, cookie);
    expect(created.status).toBe(403);
    expect(created.data.error.code).toBe("FORBIDDEN");

    const patched = await call("PATCH", "/api/service-points/11111111-2222-4333-8444-555555555555", { name: "x" }, cookie);
    expect(patched.status).toBe(403);
    const removed = await call("DELETE", "/api/service-points/11111111-2222-4333-8444-555555555555", undefined, cookie);
    expect(removed.status).toBe(403);
  });

  test("a lead can manage points and soft-deleted points leave the default list", async () => {
    const cookie = await login(LEAD);
    const created = await call("POST", "/api/service-points", point, cookie);
    expect(created.status).toBe(200);
    const id = created.data[0].id;

    const patched = await call("PATCH", `/api/service-points/${id}`, { name: "Renamed" }, cookie);
    expect(patched.status).toBe(200);
    expect(patched.data[0].name).toBe("Renamed");

    const removed = await call("DELETE", `/api/service-points/${id}`, undefined, cookie);
    expect(removed.status).toBe(200);

    const list = await call("GET", "/api/service-points", undefined, cookie);
    expect(list.data).toHaveLength(0);
    const withInactive = await call("GET", "/api/service-points?includeInactive=true", undefined, cookie);
    expect(withInactive.data).toHaveLength(1);
  });

  test("a volunteer can read the service point list", async () => {
    const lead = await login(LEAD);
    await call("POST", "/api/service-points", point, lead);
    const volunteer = await login(VOLUNTEER);
    const list = await call("GET", "/api/service-points", undefined, volunteer);
    expect(list.status).toBe(200);
    expect(list.data).toHaveLength(1);
  });

  test("missing patch/delete returns 404 and empty patch is rejected", async () => {
    const cookie = await login(LEAD);
    const missingId = "11111111-2222-4333-8444-555555555555";

    const patched = await call("PATCH", `/api/service-points/${missingId}`, { name: "Nope" }, cookie);
    expect(patched.status).toBe(404);
    expect(patched.data.error.code).toBe("NOT_FOUND");

    const removed = await call("DELETE", `/api/service-points/${missingId}`, undefined, cookie);
    expect(removed.status).toBe(404);
    expect(removed.data.error.code).toBe("NOT_FOUND");

    const created = await call("POST", "/api/service-points", point, cookie);
    expect(created.status).toBe(200);
    const id = created.data[0].id;

    const emptyPatch = await call("PATCH", `/api/service-points/${id}`, {}, cookie);
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.data.error.code).toBe("VALIDATION_ERROR");
  });
});
