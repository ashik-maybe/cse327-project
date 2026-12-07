import { beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { call, LEAD, login, resetDb, testDb, VOLUNTEER } from "./helpers";
import { users } from "../../src/db/schema";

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

  test("logout with an invalid session still succeeds and clears the cookie", async () => {
    // Regression: an expired/invalid cookie must be clearable, otherwise the
    // frontend proxy (which trusts cookie presence) loops /login <-> /dashboard.
    const res = await call("POST", "/api/auth/logout", undefined, "campbridge_session=garbage");
    expect(res.status).toBe(200);
    expect(res.data.ok).toBe(true);
    expect(res.cookie ?? "").toContain("Max-Age=0");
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

  test("duplicate email registration returns a controlled 409", async () => {
    const first = await call("POST", "/api/auth/register", {
      name: "Dup User",
      email: "dup@test.local",
      password: "pass1234",
    });
    expect(first.status).toBe(200);

    const second = await call("POST", "/api/auth/register", {
      name: "Dup User 2",
      email: "dup@test.local",
      password: "pass1234",
    });
    expect(second.status).toBe(409);
    expect(second.data.error.code).toBe("EMAIL_ALREADY_EXISTS");
    expect(second.data.error.message).toBe("Email is already registered");
  });

  test("voluntary password reset requires the current password", async () => {
    const cookie = await login(VOLUNTEER);

    const missing = await call("POST", "/api/auth/reset-password", { password: "newpass1234" }, cookie);
    expect(missing.status).toBe(401);
    expect(missing.data.error.code).toBe("INVALID_CREDENTIALS");

    const wrong = await call(
      "POST",
      "/api/auth/reset-password",
      { password: "newpass1234", currentPassword: "not-the-password" },
      cookie,
    );
    expect(wrong.status).toBe(401);
    expect(wrong.data.error.code).toBe("INVALID_CREDENTIALS");

    // Password unchanged: original credentials still work, session intact.
    const me = await call("GET", "/api/auth/me", undefined, cookie);
    expect(me.data.user?.email).toBe(VOLUNTEER);
  });

  test("password reset revokes other sessions and keeps the current client signed in", async () => {
    const first = await call("POST", "/api/auth/login", { email: VOLUNTEER, password: "pass1234" });
    const cookieA = (first.cookie ?? "").split(";")[0];
    const second = await call("POST", "/api/auth/login", { email: VOLUNTEER, password: "pass1234" });
    const cookieB = (second.cookie ?? "").split(";")[0];

    const reset = await call(
      "POST",
      "/api/auth/reset-password",
      { password: "newpass1234", currentPassword: "pass1234" },
      cookieA,
    );
    expect(reset.status).toBe(200);
    expect(reset.data.ok).toBe(true);
    const freshCookie = (reset.cookie ?? "").split(";")[0];
    expect(freshCookie).not.toBe("");

    // The second (pre-reset) session is revoked server-side.
    const stale = await call("GET", "/api/auth/me", undefined, cookieB);
    expect(stale.data.user).toBeNull();

    // The resetting client got a fresh cookie for the new session version.
    const me = await call("GET", "/api/auth/me", undefined, freshCookie);
    expect(me.data.user?.email).toBe(VOLUNTEER);

    const oldPassword = await call("POST", "/api/auth/login", { email: VOLUNTEER, password: "pass1234" });
    expect(oldPassword.status).toBe(401);
    const newPassword = await call("POST", "/api/auth/login", { email: VOLUNTEER, password: "newpass1234" });
    expect(newPassword.status).toBe(200);
  });

  test("forced password reset does not require the current password", async () => {
    await testDb.update(users).set({ mustResetPassword: true }).where(eq(users.email, LEAD));
    const cookie = await login(LEAD);

    const reset = await call("POST", "/api/auth/reset-password", { password: "forced-new-pass" }, cookie);
    expect(reset.status).toBe(200);
    expect(reset.data.ok).toBe(true);

    const freshCookie = (reset.cookie ?? "").split(";")[0];
    const me = await call("GET", "/api/auth/me", undefined, freshCookie);
    expect(me.data.user?.mustResetPassword).toBe(false);

    const [row] = await testDb.select({ mustResetPassword: users.mustResetPassword }).from(users).where(eq(sql`lower(${users.email})`, LEAD)).limit(1);
    expect(row.mustResetPassword).toBe(false);
  });

  test("password reset endpoint is rate limited", async () => {
    const cookie = await login(VOLUNTEER);
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      const res = await call(
        "POST",
        "/api/auth/reset-password",
        { password: "newpass1234", currentPassword: "wrong-password" },
        cookie,
      );
      statuses.push(res.status);
      if (res.status === 429) break;
    }
    expect(statuses[0]).toBe(401);
    expect(statuses).toContain(429);
  });

  test("exhausting the reset bucket does not lock login from the same client", async () => {
    const cookie = await login(VOLUNTEER);
    let resetLimited = false;
    for (let i = 0; i < 15; i++) {
      const res = await call(
        "POST",
        "/api/auth/reset-password",
        { password: "newpass1234", currentPassword: "wrong-password" },
        cookie,
      );
      if (res.status === 429) {
        resetLimited = true;
        break;
      }
    }
    expect(resetLimited).toBe(true);

    // Same process/IP, separate per-IP and per-account buckets for login.
    const loginAfter = await call("POST", "/api/auth/login", {
      email: VOLUNTEER,
      password: "pass1234",
    });
    expect(loginAfter.status).toBe(200);
  });

  test("validation errors include field and issueCode", async () => {
    const res = await call("POST", "/api/auth/register", {
      name: "Short Pass",
      email: "short-pass@test.local",
      password: "short",
    });
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("VALIDATION_ERROR");
    expect(typeof res.data.error.issueCode).toBe("string");
    expect(res.data.error.issueCode.length).toBeGreaterThan(0);
    expect(res.data.error.field).toBe("password");
  });
});
