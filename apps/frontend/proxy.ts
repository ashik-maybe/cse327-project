import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

const AUTH_ROUTES = ["/login", "/register"]
const SESSION_COOKIE = process.env.AUTH_COOKIE_NAME ?? "campbridge_session"

/*
 * Cookie-presence-only trust is deliberate here, not an oversight:
 * - Edge middleware cannot validate the backend's HMAC session token (the
 *   signing secret and session store live on the API side), so it only
 *   decides whether a browser looks signed in for routing purposes.
 * - The backend remains the real security boundary: every API route
 *   validates the session and enforces authorization independently.
 * - A stale/invalid cookie would otherwise loop /login <-> /dashboard.
 *   AuthProvider's SESSION_EXPIRED handler calls the idempotent
 *   POST /api/auth/logout first, which clears the cookie even when the
 *   session is already invalid, breaking that loop.
 * Keep the routing logic below limited to presence checks.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value)

  if (AUTH_ROUTES.includes(pathname) && hasSession) {
    return NextResponse.redirect(new URL("/dashboard", request.url))
  }

  if (!hasSession && !AUTH_ROUTES.includes(pathname)) {
    return NextResponse.redirect(new URL("/login", request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/dashboard/:path*", "/cases/:path*", "/safety/:path*", "/map/:path*", "/settings/:path*", "/login", "/register"],
}
