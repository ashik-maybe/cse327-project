import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { call, login, resetDb, VOLUNTEER } from "./helpers";
import { env } from "../../src/env";

const ORIGINAL_ENV = {
  aiBaseUrl: env.aiBaseUrl,
  aiApiKey: env.aiApiKey,
  aiModel: env.aiModel,
  aiProvider: env.aiProvider,
};

function restoreEnv() {
  env.aiBaseUrl = ORIGINAL_ENV.aiBaseUrl;
  env.aiApiKey = ORIGINAL_ENV.aiApiKey;
  env.aiModel = ORIGINAL_ENV.aiModel;
  env.aiProvider = ORIGINAL_ENV.aiProvider;
}

function clearAiConfig() {
  env.aiBaseUrl = "";
  env.aiApiKey = "";
  env.aiModel = "";
}

function setDummyAiConfig() {
  env.aiBaseUrl = "https://example.invalid/v1";
  env.aiApiKey = "test-key";
  env.aiModel = "test-model";
}

describe("ai routes", () => {
  beforeEach(async () => {
    await resetDb();
    restoreEnv();
  });
  afterEach(() => {
    restoreEnv();
  });

  test("ai endpoints require authentication", async () => {
    const res = await call("POST", "/api/ai/triage", { text: "need shelter" });
    expect(res.status).toBe(401);
  });

  test("sample intake returns the stable fixture without remote config", async () => {
    clearAiConfig();
    const cookie = await login(VOLUNTEER);
    const res = await call("POST", "/api/ai/case-intake", { sampleId: "sample-1" }, cookie);
    expect(res.status).toBe(200);
    expect(res.data.provider).toBe("sample");
    expect(res.data.category).toBe("shelter");
  });

  test("audio-only intake without remote config returns 400 AI_UNAVAILABLE in auto mode", async () => {
    env.aiProvider = "auto";
    clearAiConfig();
    const cookie = await login(VOLUNTEER);
    const res = await call("POST", "/api/ai/case-intake", { audioBase64: "ZmFrZQ==", audioMimeType: "audio/webm" }, cookie);
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("AI_UNAVAILABLE");
  });

  test("unsupported audio format returns 400 AUDIO_FORMAT_UNSUPPORTED before any provider call", async () => {
    env.aiProvider = "auto";
    setDummyAiConfig();
    const cookie = await login(VOLUNTEER);
    const res = await call("POST", "/api/ai/case-intake", { audioBase64: "ZmFrZQ==", audioMimeType: "audio/flac" }, cookie);
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("AUDIO_FORMAT_UNSUPPORTED");
  });

  test("remote mode with incomplete config returns explicit 503 AI_NOT_CONFIGURED", async () => {
    env.aiProvider = "remote";
    clearAiConfig();
    const cookie = await login(VOLUNTEER);

    const triageRes = await call("POST", "/api/ai/triage", { text: "need shelter" }, cookie);
    expect(triageRes.status).toBe(503);
    expect(triageRes.data.error.code).toBe("AI_NOT_CONFIGURED");

    const intakeRes = await call("POST", "/api/ai/case-intake", { banglaText: "আমার ঘর ভেঙেছে" }, cookie);
    expect(intakeRes.status).toBe(503);
    expect(intakeRes.data.error.code).toBe("AI_NOT_CONFIGURED");

    const followUpRes = await call("POST", "/api/ai/follow-up", { summary: "Family needs shelter", category: "shelter" }, cookie);
    expect(followUpRes.status).toBe(503);
    expect(followUpRes.data.error.code).toBe("AI_NOT_CONFIGURED");
  });

  test("whitespace-only triage text is rejected as invalid", async () => {
    const cookie = await login(VOLUNTEER);
    const res = await call("POST", "/api/ai/triage", { text: "   " }, cookie);
    expect(res.status).toBe(400);
  });

  test("audio with sampleId does not require audioMimeType (sample path wins)", async () => {
    clearAiConfig();
    const cookie = await login(VOLUNTEER);
    const res = await call("POST", "/api/ai/case-intake", { sampleId: "sample-2", audioBase64: "ZmFrZQ==" }, cookie);
    expect(res.status).toBe(200);
    expect(res.data.provider).toBe("sample");
    expect(res.data.category).toBe("health");
  });
});
