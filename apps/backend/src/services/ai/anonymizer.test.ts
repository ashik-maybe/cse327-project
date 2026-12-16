import { afterEach, describe, expect, test } from "bun:test";
import { anonymizeText, redactWithRegex } from "./anonymizer";
import { env } from "../../env";

function expectRedacted(input: string) {
  const result = redactWithRegex(input);
  expect(result.count).toBeGreaterThan(0);
  expect(result.text).toContain("[REDACTED]");
  expect(result.text).not.toContain(input);
}

describe("anonymizer", () => {
  test("redacts Bangladeshi mobile numbers", () => {
    expectRedacted("call 01712345678");
  });

  test("redacts Bengali digit runs", () => {
    expectRedacted("০১৭১২৩৪৫৬৭৮");
  });

  test("redacts introduced names", () => {
    expectRedacted("My name is Karim");
    expectRedacted("আমার নাম করিম");
  });

  test("redacts spaced NID numbers", () => {
    expectRedacted("NID 1990 1234 567890");
  });

  test("leaves ordinary text untouched", () => {
    const result = redactWithRegex("The shelter roof needs repair");
    expect(result.count).toBe(0);
    expect(result.text).toBe("The shelter roof needs repair");
  });
});

describe("anonymizer corpus (realistic camp notes)", () => {
  test("does not harden false positives into redactions", () => {
    // "name" inside another word must not match.
    expect(redactWithRegex("username: admin logged in").count).toBe(0);
    // Inflected Bangla word starting with নাম must not match.
    expect(redactWithRegex("নামের তালিকা দিলাম").count).toBe(0);
    // Lowercase adjective after "I am" is not a capitalized name.
    expect(redactWithRegex("I am hungry today").count).toBe(0);
    // Bangla adjective phrase: আমি + adjective + verb is not a name introduction.
    expect(redactWithRegex("আমি ভালো আছি").count).toBe(0);
  });

  test("redacts only the location, not the label, in 'name of the camp is Block C'", () => {
    const result = redactWithRegex("The name of the camp is Block C near the river");
    expect(result.text).toBe("The name of the camp is [REDACTED] near the river");
  });

  test("redacts unlabeled Bangla name introductions", () => {
    expect(redactWithRegex("আমি করিম").text).toBe("[REDACTED]");
    const result = redactWithRegex("আমি করিম, Camp 4 Block B তে থাকি");
    expect(result.text).not.toContain("করিম");
    expect(result.text).not.toContain("Camp 4");
    expect(result.text).not.toContain("Block B");
    expect(result.count).toBeGreaterThanOrEqual(3);
  });

  test("redacts capitalized English name introductions and phones together", () => {
    const result = redactWithRegex("I am Karim Rahman, call 01712-345678");
    expect(result.text).not.toContain("Karim");
    expect(result.text).not.toContain("Rahman");
    expect(result.text).not.toContain("01712");
    expect(result.count).toBe(2);
  });

  test("redacts dates of birth and labeled ages", () => {
    const result = redactWithRegex("Call me at 01712345678, DOB 12/03/1998, age 34");
    expect(result.text).not.toContain("01712345678");
    expect(result.text).not.toContain("12/03/1998");
    expect(result.text).not.toContain("age 34");
    expect(result.count).toBe(3);
  });

  test("redacts Bangla dates of birth", () => {
    const result = redactWithRegex("জন্ম তারিখ ১২/০৩/১৯৯৮");
    expect(result.count).toBe(1);
    expect(result.text).not.toContain("১২/০৩/১৯৯৮");
  });

  test("redacts labeled passport numbers alongside spaced NIDs", () => {
    const result = redactWithRegex("Passport: AB1234567, NID 1990 1234 567890");
    expect(result.text).not.toContain("AB1234567");
    expect(result.text).not.toContain("1990 1234 567890");
    expect(result.count).toBe(2);
  });

  test("redacts camp structure locations in English and Bangla", () => {
    const en = redactWithRegex("Sector 7, house 12, room 3");
    expect(en.text).not.toContain("Sector 7");
    expect(en.text).not.toContain("house 12");
    expect(en.text).not.toContain("room 3");
    expect(en.count).toBe(3);

    const bn = redactWithRegex("ক্যাম্প ৪ ব্লক বি তে থাকি");
    expect(bn.text).not.toContain("ক্যাম্প ৪");
    expect(bn.text).not.toContain("ব্লক বি");
    expect(bn.count).toBe(2);
  });

  test("redacts URLs before the name pattern can mangle query parameters", () => {
    const result = redactWithRegex("See https://example.com/?name=karim for details");
    expect(result.text).toBe("See [REDACTED] for details");
  });

  test("handles a realistic mixed Bangla/English note end to end", () => {
    const input = "আমার নাম রহিম, Camp 12, Block D. Call 01712345678. My son has fever.";
    const result = redactWithRegex(input);
    expect(result.text).not.toContain("রহিম");
    expect(result.text).not.toContain("01712345678");
    expect(result.text).toContain("My son has fever");
  });
});

describe("anonymizeText remote mode", () => {
  const originalEnv = {
    aiBaseUrl: env.aiBaseUrl,
    aiApiKey: env.aiApiKey,
    aiModel: env.aiModel,
    aiProvider: env.aiProvider,
  };
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    env.aiBaseUrl = originalEnv.aiBaseUrl;
    env.aiApiKey = originalEnv.aiApiKey;
    env.aiModel = originalEnv.aiModel;
    env.aiProvider = originalEnv.aiProvider;
    globalThis.fetch = originalFetch;
  });

  test("remote mode with useAi and no config throws AI_NOT_CONFIGURED", async () => {
    env.aiProvider = "remote";
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    await expect(anonymizeText("call 01712345678", true)).rejects.toThrow("AI_NOT_CONFIGURED");
  });

  test("auto mode with no config keeps the regex-first result", async () => {
    env.aiProvider = "auto";
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    const result = await anonymizeText("call 01712345678", true);
    expect(result.provider).toBe("regex");
    expect(result.anonymizedText).not.toContain("01712345678");
    expect(result.redactionCount).toBe(1);
  });

  test("auto mode with useAi absent is unchanged", async () => {
    const result = await anonymizeText("call 01712345678");
    expect(result.provider).toBe("regex");
    expect(result.anonymizedText).not.toContain("01712345678");
  });

  test("remote mode surfaces a classified error when cleanup fails", async () => {
    env.aiProvider = "remote";
    env.aiBaseUrl = "https://example.invalid/v1";
    env.aiApiKey = "test-key";
    env.aiModel = "test-model";
    globalThis.fetch = (async () => {
      throw new TypeError("network down");
    }) as unknown as typeof fetch;
    await expect(anonymizeText("call 01712345678", true)).rejects.toThrow("AI_NETWORK_ERROR");
  });
});
