import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { env } from "../../env";
import { caseIntake, followUp, triage } from "./ai.service";
import { hasRemoteConfig, intakeAudioWithRemote, resetAiTierStateForTests } from "./openai.provider";

describe("caseIntake error mapping inputs", () => {
  test("throws SAMPLE_NOT_FOUND for unknown sample", async () => {
    await expect(caseIntake({ sampleId: "missing-sample" })).rejects.toThrow("SAMPLE_NOT_FOUND");
  });

  test("throws TEXT_REQUIRED when no text, sample, or audio is provided", async () => {
    await expect(caseIntake({})).rejects.toThrow("TEXT_REQUIRED");
    await expect(caseIntake({ banglaText: "   " })).rejects.toThrow("TEXT_REQUIRED");
  });

  test("throws AUDIO_REQUIRES_AI when audio is provided without remote AI config", async () => {
    if (hasRemoteConfig() || env.whisperBaseUrl) return; // environment provides audio-capable path; cannot assert this branch
    await expect(
      caseIntake({ audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" }),
    ).rejects.toThrow("AUDIO_REQUIRES_AI");
  });

  test("returns a safe fallback when remote is configured path is unavailable but sample is used", async () => {
    const result = await caseIntake({ sampleId: "sample-1" });
    expect(result.provider).toBe("sample");
    expect(result.originalText).toContain("ছাউনি");
    expect(result.category).toBe("shelter");
  });
});

describe("AI_PROVIDER=remote with incomplete config", () => {
  const original = {
    aiBaseUrl: env.aiBaseUrl,
    aiApiKey: env.aiApiKey,
    aiModel: env.aiModel,
    aiProvider: env.aiProvider,
    aiLocalBaseUrl: env.aiLocalBaseUrl,
    aiLocalApiKey: env.aiLocalApiKey,
    aiLocalModel: env.aiLocalModel,
    whisperBaseUrl: env.whisperBaseUrl,
  };

  afterEach(() => {
    env.aiBaseUrl = original.aiBaseUrl;
    env.aiApiKey = original.aiApiKey;
    env.aiModel = original.aiModel;
    env.aiProvider = original.aiProvider;
    env.aiLocalBaseUrl = original.aiLocalBaseUrl;
    env.aiLocalApiKey = original.aiLocalApiKey;
    env.aiLocalModel = original.aiLocalModel;
    env.whisperBaseUrl = original.whisperBaseUrl;
  });

  function setRemoteMisconfigured() {
    env.aiProvider = "remote";
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    env.aiLocalBaseUrl = "";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "";
    env.whisperBaseUrl = "";
  }

  test("text intake throws AI_NOT_CONFIGURED instead of silently falling back", async () => {
    setRemoteMisconfigured();
    await expect(caseIntake({ banglaText: "আমার ঘর ভেঙেছে" })).rejects.toThrow("AI_NOT_CONFIGURED");
  });

  test("triage throws AI_NOT_CONFIGURED instead of silently falling back", async () => {
    setRemoteMisconfigured();
    await expect(triage("need shelter")).rejects.toThrow("AI_NOT_CONFIGURED");
  });

  test("follow-up throws AI_NOT_CONFIGURED instead of silently falling back", async () => {
    setRemoteMisconfigured();
    await expect(followUp("Family needs shelter", "shelter")).rejects.toThrow("AI_NOT_CONFIGURED");
  });

  test("audio intake throws AI_NOT_CONFIGURED (distinct from auto-mode AUDIO_REQUIRES_AI)", async () => {
    setRemoteMisconfigured();
    await expect(caseIntake({ audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" })).rejects.toThrow("AI_NOT_CONFIGURED");
  });

  test("auto mode with incomplete config still falls back deterministically", async () => {
    env.aiProvider = "auto";
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    const result = await triage("আমার ঘর ভেঙে গেছে, বাচ্চাদের নিয়ে বিপদে আছি");
    expect(result.provider).toBe("fallback");
    expect(["low", "medium", "high", "critical"]).toContain(result.urgency);
  });
});

describe("intakeAudioWithRemote", () => {
  test("throws AUDIO_FORMAT_UNSUPPORTED before remote call for unsupported mime types", async () => {
    await expect(intakeAudioWithRemote("ZmFrZQ==", "audio/flac")).rejects.toThrow(
      "AUDIO_FORMAT_UNSUPPORTED",
    );
    await expect(intakeAudioWithRemote("ZmFrZQ==", "text/plain")).rejects.toThrow(
      "AUDIO_FORMAT_UNSUPPORTED",
    );
  });
});

describe("caseIntake audio tier chain (Gemini primary, whisper fallback)", () => {
  const original = {
    aiBaseUrl: env.aiBaseUrl,
    aiApiKey: env.aiApiKey,
    aiModel: env.aiModel,
    aiProvider: env.aiProvider,
    aiLocalBaseUrl: env.aiLocalBaseUrl,
    aiLocalApiKey: env.aiLocalApiKey,
    aiLocalModel: env.aiLocalModel,
    whisperBaseUrl: env.whisperBaseUrl,
  };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    env.aiBaseUrl = "http://cloud.example/v1";
    env.aiApiKey = "test-key";
    env.aiModel = "cloud-model";
    env.aiProvider = "auto";
    env.aiLocalBaseUrl = "";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "";
    env.whisperBaseUrl = "http://127.0.0.1:8081";
    resetAiTierStateForTests();
  });

  afterEach(() => {
    env.aiBaseUrl = original.aiBaseUrl;
    env.aiApiKey = original.aiApiKey;
    env.aiModel = original.aiModel;
    env.aiProvider = original.aiProvider;
    env.aiLocalBaseUrl = original.aiLocalBaseUrl;
    env.aiLocalApiKey = original.aiLocalApiKey;
    env.aiLocalModel = original.aiLocalModel;
    env.whisperBaseUrl = original.whisperBaseUrl;
    globalThis.fetch = originalFetch;
    resetAiTierStateForTests();
  });

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  test("a. cloud audio success uses Gemini primary and does not call whisper", async () => {
    const calls: Array<{ url: string; body: any }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}"));
      calls.push({ url, body });
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                transcript: "আমার ঘর ভেঙে গেছে",
                englishSummary: "My house is broken.",
                category: "shelter",
                urgency: "high",
              }),
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    let transcribeCalled = 0;
    const transcribeFake = async () => {
      transcribeCalled++;
      throw new Error("TRANSCRIBE_SHOULD_NOT_BE_CALLED");
    };

    const result = await caseIntake(
      { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" },
      { transcribe: transcribeFake as any },
    );

    expect(result.provider).toBe("remote");
    expect(result.originalText).toBe("আমার ঘর ভেঙে গেছে");
    expect(transcribeCalled).toBe(0);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("http://cloud.example/v1/chat/completions");
    const parts = calls[0].body?.messages?.[0]?.content;
    expect(Array.isArray(parts)).toBe(true);
    expect(parts.some((p: any) => p?.type === "input_audio")).toBe(true);
  });

  test("b. cloud audio fails (500) then falls back to whisper transcript + text intake", async () => {
    const calls: Array<{ url: string; body: any; status: number }> = [];
    let callNo = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      callNo++;
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (callNo === 1) {
        calls.push({ url, body, status: 500 });
        return jsonResponse({ error: "boom" }, 500);
      }
      calls.push({ url, body, status: 200 });
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                englishSummary: "Family needs shelter.",
                category: "shelter",
                urgency: "high",
              }),
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    let transcribeCalled = 0;
    const transcribeFake = async (_audio: string, _mime: string) => {
      transcribeCalled++;
      return "বাংলা ট্রান্সক্রিপ্ট";
    };

    const result = await caseIntake(
      { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" },
      { transcribe: transcribeFake as any },
    );

    expect(result.originalText).toBe("বাংলা ট্রান্সক্রিপ্ট");
    expect(result.provider).toBe("remote");
    expect(transcribeCalled).toBe(1);
    expect(calls.length).toBe(2);
    expect(calls[0].status).toBe(500);
    expect(calls[0].body?.messages?.[0]?.content?.some?.((p: any) => p?.type === "input_audio")).toBe(true);
    expect(calls[1].status).toBe(200);
    // second call is text intake (string content), not audio
    expect(typeof calls[1].body?.messages?.[0]?.content).toBe("string");
  });

  test("c. cloud audio fails and whisper fails WHISPER_UNREACHABLE -> AUDIO_NETWORK_ERROR", async () => {
    globalThis.fetch = (async () => jsonResponse({ error: "boom" }, 500)) as unknown as typeof fetch;

    const transcribeFake = async () => {
      throw new Error("WHISPER_UNREACHABLE");
    };

    await expect(
      caseIntake(
        { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" },
        { transcribe: transcribeFake as any },
      ),
    ).rejects.toThrow("AUDIO_NETWORK_ERROR");
  });

  test("d. cloud audio fails and whisper returns empty transcript error -> AUDIO_TRANSCRIPTION_FAILED", async () => {
    globalThis.fetch = (async () => jsonResponse({ error: "boom" }, 500)) as unknown as typeof fetch;

    const transcribeFake = async () => {
      throw new Error("WHISPER_EMPTY_TRANSCRIPT");
    };

    await expect(
      caseIntake(
        { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" },
        { transcribe: transcribeFake as any },
      ),
    ).rejects.toThrow("AUDIO_TRANSCRIPTION_FAILED");
  });

  test("e. whisper-only mode (no cloud audio) uses transcribe and no cloud audio fetch", async () => {
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
    env.aiLocalBaseUrl = "";
    env.aiLocalApiKey = "";
    env.aiLocalModel = "";
    env.whisperBaseUrl = "http://127.0.0.1:8081";
    env.aiProvider = "auto";
    resetAiTierStateForTests();

    const calls: Array<{ url: string; body: any }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return jsonResponse({ error: "should not be called" }, 500);
    }) as unknown as typeof fetch;

    let transcribeCalled = 0;
    const transcribeFake = async () => {
      transcribeCalled++;
      return "বাংলা ট্রান্সক্রিপ্ট";
    };

    const result = await caseIntake(
      { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" },
      { transcribe: transcribeFake as any },
    );

    expect(transcribeCalled).toBe(1);
    expect(result.originalText).toBe("বাংলা ট্রান্সক্রিপ্ট");
    // no cloud/local text configured in auto mode -> deterministic fallback
    expect(result.provider).toBe("fallback");
    // no fetch at all (no cloud audio, no text remote tier)
    expect(calls.length).toBe(0);
  });

  test("f. unsupported format fails before calling cloud or whisper", async () => {
    let fetchCalled = 0;
    globalThis.fetch = (async () => {
      fetchCalled++;
      return jsonResponse({}, 200);
    }) as unknown as typeof fetch;

    let transcribeCalled = 0;
    const transcribeFake = async () => {
      transcribeCalled++;
      return "should not happen";
    };

    await expect(
      caseIntake(
        { audioBase64: "ZmFrZQ==", audioMimeType: "audio/flac" },
        { transcribe: transcribeFake as any },
      ),
    ).rejects.toThrow("AUDIO_FORMAT_UNSUPPORTED");

    expect(fetchCalled).toBe(0);
    expect(transcribeCalled).toBe(0);
  });

  test("g. unknown cloud defect rethrows raw and does not fallback to whisper", async () => {
    globalThis.fetch = (async () => {
      throw new RangeError("boom-raw");
    }) as unknown as typeof fetch;

    let transcribeCalled = 0;
    const transcribeFake = async () => {
      transcribeCalled++;
      return "should not happen";
    };

    await expect(
      caseIntake(
        { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" },
        { transcribe: transcribeFake as any },
      ),
    ).rejects.toThrow("boom-raw");

    expect(transcribeCalled).toBe(0);
  });
});
