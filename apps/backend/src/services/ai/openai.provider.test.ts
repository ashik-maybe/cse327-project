import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { env } from "../../env";
import {
  anonymizeCleanupWithRemote,
  audioFormat,
  followUpWithRemote,
  hasRemoteConfig,
  intakeAudioWithRemote,
  intakeWithRemote,
  parseJsonObject,
  resetAiTierStateForTests,
  unwrapNote,
} from "./openai.provider";

describe("openai-compatible response parsing", () => {
  test("parses a bare JSON object", () => {
    expect(parseJsonObject('{"category":"health","urgency":"high"}')).toEqual({
      category: "health",
      urgency: "high",
    });
  });

  test("strips markdown fences", () => {
    expect(parseJsonObject('```json\n{"category":"food"}\n```')).toEqual({ category: "food" });
  });

  test("extracts JSON surrounded by prose", () => {
    expect(parseJsonObject('Here is the result: {"category":"wash"} — thanks')).toEqual({
      category: "wash",
    });
  });

  test("rejects text with no object", () => {
    expect(() => parseJsonObject("no json here")).toThrow("AI_BAD_JSON");
  });

  test("rejects malformed JSON inside braces as AI_BAD_JSON (not a raw SyntaxError)", () => {
    expect(() => parseJsonObject('{"category":}')).toThrow("AI_BAD_JSON");
    expect(() => parseJsonObject('{"category":"health",}')).toThrow("AI_BAD_JSON");
    expect(() => parseJsonObject('prefix {"a": [1,} suffix')).toThrow("AI_BAD_JSON");
  });
});

describe("remote model output validation (mocked fetch)", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    aiBaseUrl: env.aiBaseUrl,
    aiApiKey: env.aiApiKey,
    aiModel: env.aiModel,
    aiProvider: env.aiProvider,
    aiLocalBaseUrl: env.aiLocalBaseUrl,
    aiLocalApiKey: env.aiLocalApiKey,
    aiLocalModel: env.aiLocalModel,
    aiLocalTimeoutMs: env.aiLocalTimeoutMs,
  };

  function mockChatContent(content: string) {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
  }

  beforeEach(() => {
    env.aiBaseUrl = "https://example.invalid/v1";
    env.aiApiKey = "test-key";
    env.aiModel = "test-model";
    env.aiProvider = "auto";
    env.aiLocalBaseUrl = "";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "";
    env.aiLocalTimeoutMs = 120000;
    resetAiTierStateForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.aiBaseUrl = originalEnv.aiBaseUrl;
    env.aiApiKey = originalEnv.aiApiKey;
    env.aiModel = originalEnv.aiModel;
    env.aiProvider = originalEnv.aiProvider;
    env.aiLocalBaseUrl = originalEnv.aiLocalBaseUrl;
    env.aiLocalApiKey = originalEnv.aiLocalApiKey;
    env.aiLocalModel = originalEnv.aiLocalModel;
    env.aiLocalTimeoutMs = originalEnv.aiLocalTimeoutMs;
    resetAiTierStateForTests();
  });

  test("accepts and normalizes a valid intake response", async () => {
    mockChatContent(JSON.stringify({ englishSummary: "  Family needs shelter. ", category: "SHELTER", urgency: "High" }));
    const result = await intakeWithRemote("বাংলা নোট");
    expect(result.englishSummary).toBe("Family needs shelter.");
    expect(result.category).toBe("shelter");
    expect(result.urgency).toBe("high");
    expect(result.nextContact).toBe("Shelter Focal Point");
  });

  test("rejects an empty englishSummary as AI_BAD_RESPONSE", async () => {
    mockChatContent(JSON.stringify({ englishSummary: "   ", category: "food", urgency: "low" }));
    await expect(intakeWithRemote("text")).rejects.toThrow("AI_BAD_RESPONSE");
  });

  test("rejects an oversized englishSummary as AI_BAD_RESPONSE", async () => {
    mockChatContent(JSON.stringify({ englishSummary: "x".repeat(2001), category: "food", urgency: "low" }));
    await expect(intakeWithRemote("text")).rejects.toThrow("AI_BAD_RESPONSE");
  });

  test("rejects an empty audio transcript as AI_BAD_RESPONSE", async () => {
    mockChatContent(JSON.stringify({ transcript: "  ", englishSummary: "Stuff", category: "food", urgency: "low" }));
    await expect(intakeAudioWithRemote("ZmFrZQ==", "audio/wav")).rejects.toThrow("AI_BAD_RESPONSE");
  });

  test("rejects malformed model JSON as AI_BAD_JSON through the intake path", async () => {
    mockChatContent('{"englishSummary":');
    await expect(intakeWithRemote("text")).rejects.toThrow("AI_BAD_JSON");
  });

  test("rejects oversized anonymize cleanup output", async () => {
    mockChatContent("y".repeat(10001));
    await expect(anonymizeCleanupWithRemote("text")).rejects.toThrow("AI_RESPONSE_TOO_LARGE");
  });

  test("rejects empty follow-up suggestions", async () => {
    mockChatContent("   ");
    await expect(followUpWithRemote("summary")).rejects.toThrow("AI_EMPTY_RESPONSE");
  });

  test("anonymize cleanup strips an echoed <note> wrapper", async () => {
    mockChatContent("<note>\n[REDACTED], ফোন [REDACTED], [REDACTED] তে আবার হুমকি পেয়েছি\n</note>");
    const result = await anonymizeCleanupWithRemote("text");
    expect(result).toBe("[REDACTED], ফোন [REDACTED], [REDACTED] তে আবার হুমকি পেয়েছি");
    expect(result).not.toContain("<note>");
    expect(result).not.toContain("</note>");
  });

  test("anonymize cleanup leaves unwrapped output unchanged", async () => {
    mockChatContent("[REDACTED] needs shelter");
    await expect(anonymizeCleanupWithRemote("text")).resolves.toBe("[REDACTED] needs shelter");
  });

  test("anonymize cleanup rejects empty output after unwrapping the wrapper", async () => {
    mockChatContent("<note>\n   \n</note>");
    await expect(anonymizeCleanupWithRemote("text")).rejects.toThrow("AI_EMPTY_RESPONSE");
  });

  test("follow-up strips an echoed <note> wrapper", async () => {
    mockChatContent("  <NOTE>Check in within 24 hours.</NOTE>  ");
    await expect(followUpWithRemote("summary")).resolves.toBe("Check in within 24 hours.");
  });

  test("unwrapNote handles nested wrappers and unbalanced tags", () => {
    expect(unwrapNote("<note>\n<note>inner</note>\n</note>")).toBe("inner");
    expect(unwrapNote("text with <note> inside")).toBe("text with <note> inside");
    expect(unwrapNote("<note>unclosed")).toBe("<note>unclosed");
    expect(unwrapNote("  plain  ")).toBe("plain");
  });

  test("cloud HTTP 500 then local 200 => falls back to local tier", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "local-key";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (calls.length === 1) {
        return new Response("upstream error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ englishSummary: "Local summary", category: "food", urgency: "low" }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = await intakeWithRemote("text");

    expect(result.englishSummary).toBe("Local summary");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://cloud.example/v1/chat/completions");
    expect(calls[1].url).toBe("http://127.0.0.1:8080/v1/chat/completions");

    const firstBody = JSON.parse(String(calls[0].init?.body)) as { model?: string };
    const secondBody = JSON.parse(String(calls[1].init?.body)) as { model?: string };
    expect(firstBody.model).toBe("cloud-model");
    expect(secondBody.model).toBe("local-model");
  });

  test("cloud network throw (TypeError) then local 200 => succeeds", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "local-key";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push({ url: String(input) });
      if (calls.length === 1) {
        throw new TypeError("fetch failed");
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ englishSummary: "Recovered", category: "shelter", urgency: "high" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = await intakeWithRemote("text");
    expect(result.englishSummary).toBe("Recovered");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://cloud.example/v1/chat/completions");
    expect(calls[1].url).toBe("http://127.0.0.1:8080/v1/chat/completions");
  });

  test("both tiers fail (500/500) => rejects last tier error", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push({ url: String(input) });
      return new Response("error", { status: 500 });
    }) as unknown as typeof fetch;

    await expect(intakeWithRemote("text")).rejects.toThrow("AI_HTTP_500");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://cloud.example/v1/chat/completions");
    expect(calls[1].url).toBe("http://127.0.0.1:8080/v1/chat/completions");
  });

  test("cooldown: after cloud failure next call goes straight to local; reset allows cloud again", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "local-key";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push({ url });
      if (url.startsWith("https://cloud.example/v1")) {
        return new Response("upstream error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ englishSummary: "Local ok", category: "health", urgency: "medium" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    // First call: cloud fails, local succeeds.
    const first = await intakeWithRemote("text");
    expect(first.englishSummary).toBe("Local ok");
    expect(calls.map((c) => c.url)).toEqual([
      "https://cloud.example/v1/chat/completions",
      "http://127.0.0.1:8080/v1/chat/completions",
    ]);

    // Second call: cloud is in cooldown, should go straight to local.
    calls.length = 0;
    const second = await intakeWithRemote("text");
    expect(second.englishSummary).toBe("Local ok");
    expect(calls.map((c) => c.url)).toEqual(["http://127.0.0.1:8080/v1/chat/completions"]);

    // After reset, cloud is attempted again.
    resetAiTierStateForTests();
    calls.length = 0;
    const third = await intakeWithRemote("text");
    expect(third.englishSummary).toBe("Local ok");
    expect(calls.map((c) => c.url)).toEqual([
      "https://cloud.example/v1/chat/completions",
      "http://127.0.0.1:8080/v1/chat/completions",
    ]);
  });

  test("local-only config => hasRemoteConfig() true and intake succeeds via local", async () => {
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ englishSummary: "Local only", category: "wash", urgency: "low" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    expect(hasRemoteConfig()).toBe(true);
    const result = await intakeWithRemote("text");
    expect(result.englishSummary).toBe("Local only");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://127.0.0.1:8080/v1/chat/completions");
  });

  test("audio guard: local-only tier cannot serve audio and fetch is never called", async () => {
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push({ url: String(input) });
      return new Response("should not be called", { status: 200 });
    }) as unknown as typeof fetch;

    await expect(intakeAudioWithRemote("ZmFrZQ==", "audio/wav")).rejects.toThrow("AI_NOT_CONFIGURED");
    expect(calls).toHaveLength(0);
  });

  test("Authorization: local tier with empty key sends no Authorization header", async () => {
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ englishSummary: "No auth", category: "other", urgency: "low" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = await intakeWithRemote("text");
    expect(result.englishSummary).toBe("No auth");
    expect(calls).toHaveLength(1);

    const headers = calls[0].init?.headers as Record<string, string> | undefined;
    expect(headers).toBeDefined();
    expect(headers?.["Content-Type"]).toBe("application/json");
    expect(headers?.Authorization).toBeUndefined();
    expect("Authorization" in (headers ?? {})).toBe(false);
  });

  test("both tiers fail with distinct codes => rejects LAST tier error (local 503)", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push({ url });
      return new Response("error", { status: url.startsWith("https://cloud.example") ? 500 : 503 });
    }) as unknown as typeof fetch;

    await expect(intakeWithRemote("text")).rejects.toThrow("AI_HTTP_503");
    expect(calls).toHaveLength(2);
  });

  test("malformed model JSON from cloud advances to local (parse-stage failover)", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push({ url });
      const content = url.startsWith("https://cloud.example")
        ? "not-json{{{"
        : JSON.stringify({ englishSummary: "Parsed locally", category: "health", urgency: "low" });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const result = await intakeWithRemote("text");
    expect(result.englishSummary).toBe("Parsed locally");
    expect(calls.map((c) => c.url)).toEqual([
      "https://cloud.example/v1/chat/completions",
      "http://127.0.0.1:8080/v1/chat/completions",
    ]);
  });

  test("cloud timeout advances to local", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push({ url });
      if (url.startsWith("https://cloud.example")) {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ englishSummary: "After timeout", category: "other", urgency: "low" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = await intakeWithRemote("text");
    expect(result.englishSummary).toBe("After timeout");
    expect(calls).toHaveLength(2);
  });

  test("unknown (non-coded) error does NOT advance tiers", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push({ url: String(input) });
      throw new RangeError("boom-defect");
    }) as unknown as typeof fetch;

    await expect(intakeWithRemote("text")).rejects.toThrow("boom-defect");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://cloud.example/v1/chat/completions");
  });

  test("cooldown does not skip cloud for audio (cloud is the only audio tier)", async () => {
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    let audioMode = false;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push({ url });
      if (url.startsWith("https://cloud.example")) {
        if (audioMode) {
          return new Response(
            JSON.stringify({
              choices: [{
                message: {
                  content: JSON.stringify({ transcript: "হ্যালো", englishSummary: "Hello", category: "health", urgency: "low" }),
                },
              }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("upstream error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ englishSummary: "Local ok", category: "health", urgency: "medium" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    // Text call fails cloud -> local succeeds, cloud now in cooldown.
    const first = await intakeWithRemote("text");
    expect(first.englishSummary).toBe("Local ok");

    // Audio call must still attempt cloud despite cooldown.
    calls.length = 0;
    audioMode = true;
    const audio = await intakeAudioWithRemote("ZmFrZQ==", "audio/wav");
    expect(audio.transcript).toBe("হ্যালো");
    expect(calls.map((c) => c.url)).toEqual(["https://cloud.example/v1/chat/completions"]);
  });

  test("AI_PROVIDER=fallback => no tiers, fetch never called", async () => {
    env.aiProvider = "fallback";
    env.aiBaseUrl = "https://cloud.example/v1";
    env.aiApiKey = "cloud-key";
    env.aiModel = "cloud-model";
    env.aiLocalBaseUrl = "http://127.0.0.1:8080/v1";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "local-model";

    const calls: Array<{ url: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push({ url: String(input) });
      return new Response("should not be called", { status: 200 });
    }) as unknown as typeof fetch;

    expect(hasRemoteConfig()).toBe(false);
    await expect(intakeWithRemote("text")).rejects.toThrow("AI_NOT_CONFIGURED");
    expect(calls).toHaveLength(0);
  });
});

describe("audioFormat", () => {
  test("accepts common browser and upload audio formats", () => {
    expect(audioFormat("audio/wav")).toBe("wav");
    expect(audioFormat("audio/mpeg")).toBe("mp3");
    expect(audioFormat("audio/mp3")).toBe("mp3");
    expect(audioFormat("audio/webm;codecs=opus")).toBe("webm");
    expect(audioFormat("audio/ogg;codecs=opus")).toBe("ogg");
    expect(audioFormat("audio/mp4")).toBe("mp4");
    expect(audioFormat("audio/m4a")).toBe("mp4");
  });

  test("rejects unsupported formats", () => {
    expect(audioFormat("audio/flac")).toBeNull();
    expect(audioFormat("text/plain")).toBeNull();
  });
});
