import { beforeEach, describe, expect, test } from "bun:test";
import { call, LEAD, login, resetDb, VOLUNTEER } from "./helpers";

describe("authentication lifecycle", () => {
  beforeEach(resetDb);

  test("login, me and logout with server-side revocation", async () => {
    const loginResult = await call("POST", "/api/auth/login", {
      email: VOLUNTEER,
      password: "pass1234",
    });
    expect(loginResult.status).toBe(200);
    expect(loginResult.data.user.email).toBe(VOLUNTEER);
    const cookie = (loginResult.cookie ?? "").split(";")[0];

    const me = await call("GET", "/api/auth/me", undefined, cookie);
    expect(me.data.user?.email).toBe(VOLUNTEER);

    const logout = await call("POST", "/api/auth/logout", undefined, cookie);
    expect(logout.status).toBe(200);

    const replayed = await call("GET", "/api/auth/me", undefined, cookie);
    expect(replayed.data.user).toBeNull();
  });

  test("invalid and forged sessions are rejected", async () => {
    const invalid = await call("GET", "/api/auth/me", undefined, "campbridge_session=garbage");
    expect(invalid.status).toBe(200);
    expect(invalid.data.user).toBeNull();

    const none = await call("GET", "/api/auth/me");
    expect(none.data.user).toBeNull();
  });

  test("registration cannot request the team-lead role", async () => {
    const registered = await call("POST", "/api/auth/register", {
      name: "New User",
      email: "new@test.local",
      password: "pass1234",
      role: "team_lead",
    });
    expect(registered.status).toBe(200);
    expect(registered.data.user.role).toBe("volunteer");

    const cookie = await login("new@test.local");
    const dashboard = await call("GET", "/api/users/volunteers", undefined, cookie);
    expect(dashboard.status).toBe(403);
  });

  test("wrong passwords do not issue a session", async () => {
    const result = await call("POST", "/api/auth/login", {
      email: LEAD,
      password: "wrong",
    });
    expect(result.status).toBe(401);
    expect(result.data.error.code).toBe("INVALID_CREDENTIALS");
  });
});
