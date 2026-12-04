import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { env } from "../../env";
import {
  anonymizeCleanupWithRemote,
  audioFormat,
  followUpWithRemote,
  intakeAudioWithRemote,
  intakeWithRemote,
  parseJsonObject,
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
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.aiBaseUrl = originalEnv.aiBaseUrl;
    env.aiApiKey = originalEnv.aiApiKey;
    env.aiModel = originalEnv.aiModel;
    env.aiProvider = originalEnv.aiProvider;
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
