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
});
