import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { cases, users } from "../../src/db/schema";
import { hash } from "../../src/utils/password";

export const TEST_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://campbridge:campbridge@localhost:5432/campbridge_test";

process.env.DATABASE_URL = TEST_URL;

const client = postgres(TEST_URL, { max: 1 });
export const testDb = drizzle(client);

export const VOLUNTEER = "v@test.local";
export const LEAD = "l@test.local";
export const OTHER = "v2@test.local";

export async function resetDb() {
  await testDb.execute(
    sql`TRUNCATE "audit_logs", "oauth_accounts", "case_attachments", "case_events", "case_notes", "safety_events", "safety_reports", "cases", "service_points", "rate_limits", "users" RESTART IDENTITY CASCADE`
  );
  await testDb.insert(users).values([
    { name: "Test Volunteer", email: VOLUNTEER, passwordHash: await hash("pass1234"), role: "volunteer" },
    { name: "Test Lead", email: LEAD, passwordHash: await hash("pass1234"), role: "team_lead" },
    { name: "Other Volunteer", email: OTHER, passwordHash: await hash("pass1234"), role: "volunteer" },
  ]);
}

export async function userId(email: string) {
  const [row] = await testDb.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (!row) throw new Error(`missing test user ${email}`);
  return row.id;
}

let appRef: { handle: (request: Request) => Promise<Response> } | null = null;
export async function getApp() {
  if (!appRef) appRef = (await import("../../src/app")).app;
  return appRef;
}

export async function call(
  method: string,
  path: string,
  body?: unknown,
  cookie?: string
): Promise<{ status: number; data: any; cookie: string | null }> {
  const app = await getApp();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers["cookie"] = cookie;
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  );
  const raw = await response.text();
  let data: any = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = raw;
  }
  return { status: response.status, data, cookie: response.headers.get("set-cookie") };
}

export async function login(email: string = VOLUNTEER) {
  const result = await call("POST", "/api/auth/login", { email, password: "pass1234" });
  if (result.status !== 200) throw new Error(`login failed: ${result.status}`);
  return (result.cookie ?? "").split(";")[0];
}

export async function insertCase(createdBy: string, summary = "Case") {
  const [row] = await testDb
    .insert(cases)
    .values({ createdBy, summary, category: "other", urgency: "low", status: "new" })
    .returning();
  return row;
}
