import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";

function request(path: string, cookie?: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

describe("frontend route guard", () => {
  test("unauthenticated visitors are sent to login", () => {
    const response = proxy(request("/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  test("login with a session cookie is redirected to the dashboard", () => {
    const response = proxy(request("/login", "campbridge_session=anything"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/dashboard");
  });

  test("login without a cookie is allowed", () => {
    const response = proxy(request("/login"));
    expect(response.status).toBe(200);
  });

  test("protected route with a session cookie passes through (no redirect)", () => {
    const response = proxy(request("/cases", "campbridge_session=anything"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  test("stale-cookie loop is broken by cookie clearing, not proxy heuristics", () => {
    // The proxy deliberately trusts cookie presence only (it cannot verify
    // the signed session). The loop guard lives in AuthProvider:
    // /auth/me -> user:null triggers POST /auth/logout, which always
    // clears the cookie, so the next /login request has no cookie and
    // renders the form instead of bouncing to /dashboard.
    const withCookie = proxy(request("/login", "campbridge_session=stale"));
    expect(withCookie.status).toBe(307);
    const afterLogout = proxy(request("/login"));
    expect(afterLogout.status).toBe(200);
  });
});
