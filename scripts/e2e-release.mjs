#!/usr/bin/env node
/**
 * Dependency-free API E2E proof (not browser E2E).
 * Requires a running CampBridge backend with seeded/demo accounts.
 *
 * Env:
 *   BASE_URL (default http://localhost:4000)
 *   VOLUNTEER_EMAIL (default volunteer@campbridge.local)
 *   VOLUNTEER_PASSWORD (default demo1234)
 *   LEAD_EMAIL (default lead@campbridge.local)
 *   LEAD_PASSWORD (default lead1234)
 */

const base = (process.env.BASE_URL || "http://localhost:4000").replace(/\/$/, "");
const volunteer = {
  email: process.env.VOLUNTEER_EMAIL || "volunteer@campbridge.local",
  password: process.env.VOLUNTEER_PASSWORD || "demo1234",
};
const lead = {
  email: process.env.LEAD_EMAIL || "lead@campbridge.local",
  password: process.env.LEAD_PASSWORD || "lead1234",
};

function cookieHeader(jar) {
  const pairs = [...jar.entries()].map(([k, v]) => `${k}=${v}`);
  return pairs.length ? { cookie: pairs.join("; ") } : {};
}

function captureCookies(jar, res) {
  const values = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
  for (const raw of values) {
    const first = raw.split(";", 1)[0];
    const idx = first.indexOf("=");
    if (idx > 0) jar.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
  }
}

async function req(name, method, path, { jar, json, expect = [200] } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
      ...(jar ? cookieHeader(jar) : {}),
    },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  if (jar) captureCookies(jar, res);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!expect.includes(res.status)) {
    throw new Error(`${name} failed: ${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  }
  console.log(`ok  ${name} (${res.status})`);
  return { res, body, text };
}

async function main() {
  console.log(`CampBridge API E2E proof against ${base}`);
  await req("health", "GET", "/api/health", { expect: [200] });
  await req("ready", "GET", "/api/ready", { expect: [200] });

  const volJar = new Map();
  await req("volunteer login", "POST", "/api/auth/login", { jar: volJar, json: volunteer, expect: [200] });
  const created = await req("create case", "POST", "/api/cases", {
    jar: volJar,
    expect: [200, 201],
    json: {
      summary: "E2E proof case",
      description: "Created by scripts/e2e-release.mjs",
      category: "health",
      urgency: "medium",
      status: "new",
      locationName: "Proof Block",
      nextContact: "Follow up tomorrow",
      contactChannel: "phone",
      contactValue: "+8801700000000",
      contactConsent: true,
      source: "manual",
    },
  });
  const caseId = created.body?.case?.id || created.body?.id;
  if (!caseId) throw new Error("create case did not return case id");

  await req("list cases", "GET", "/api/cases?scope=mine&limit=5", { jar: volJar, expect: [200] });
  await req("mark contacted", "POST", `/api/cases/${caseId}/mark-contacted`, { jar: volJar, expect: [200] });
  await req("export redacted csv", "GET", "/api/cases/export?mode=redacted", { jar: volJar, expect: [200] });
  await req("create safety report", "POST", "/api/safety", {
    jar: volJar,
    expect: [200, 201],
    json: {
      incidentType: "other",
      anonymizedDescription: "E2E proof anonymized safety report.",
      approximateLocation: "Block A",
      urgency: "low",
    },
  });

  const leadJar = new Map();
  await req("lead login", "POST", "/api/auth/login", { jar: leadJar, json: lead, expect: [200] });
  await req("audit logs (lead)", "GET", "/api/audit-logs?limit=10", { jar: leadJar, expect: [200] });

  console.log("PASS: API E2E proof flow completed");
}

main().catch((err) => {
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
});
