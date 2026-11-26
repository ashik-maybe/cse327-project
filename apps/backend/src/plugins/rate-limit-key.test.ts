import { describe, expect, test } from "bun:test";
import { env } from "../env";
import { clientKey } from "./rate-limit-key";

function req(headers: Record<string, string> = {}) {
  return new Request("http://localhost/test", { headers });
}

describe("rate-limit clientKey", () => {
  test("uses distinct socket IPs when trustProxy is false", () => {
    const original = env.trustProxy;
    (env as { trustProxy: boolean }).trustProxy = false;
    try {
      const a = clientKey(req({ "user-agent": "same" }), { requestIP: () => ({ address: "1.1.1.1" }) });
      const b = clientKey(req({ "user-agent": "same" }), { requestIP: () => ({ address: "2.2.2.2" }) });
      expect(a).toBe("1.1.1.1");
      expect(b).toBe("2.2.2.2");
      expect(a).not.toBe(b);
    } finally {
      (env as { trustProxy: boolean }).trustProxy = original;
    }
  });

  test("does not collapse missing-IP clients into one shared unknown bucket", () => {
    const original = env.trustProxy;
    (env as { trustProxy: boolean }).trustProxy = false;
    try {
      const a = clientKey(req({ "user-agent": "agent-a" }), { requestIP: () => null });
      const b = clientKey(req({ "user-agent": "agent-b" }), { requestIP: () => null });
      expect(a.startsWith("unknown:")).toBe(true);
      expect(b.startsWith("unknown:")).toBe(true);
      expect(a).not.toBe(b);
    } finally {
      (env as { trustProxy: boolean }).trustProxy = original;
    }
  });

  test("uses x-forwarded-for only when trustProxy is true", () => {
    const original = env.trustProxy;
    (env as { trustProxy: boolean }).trustProxy = true;
    try {
      const key = clientKey(req({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" }), { requestIP: () => ({ address: "127.0.0.1" }) });
      expect(key).toBe("9.9.9.9");
    } finally {
      (env as { trustProxy: boolean }).trustProxy = original;
    }
  });

  test("ignores x-forwarded-for when trustProxy is false", () => {
    const original = env.trustProxy;
    (env as { trustProxy: boolean }).trustProxy = false;
    try {
      const key = clientKey(req({ "x-forwarded-for": "9.9.9.9" }), { requestIP: () => ({ address: "127.0.0.1" }) });
      expect(key).toBe("127.0.0.1");
    } finally {
      (env as { trustProxy: boolean }).trustProxy = original;
    }
  });
});
