import { afterEach, describe, expect, test } from "bun:test";
import { env } from "../../env";
import { caseIntake, followUp, triage } from "./ai.service";
import { hasRemoteConfig, intakeAudioWithRemote } from "./openai.provider";

describe("caseIntake error mapping inputs", () => {
  test("throws SAMPLE_NOT_FOUND for unknown sample", async () => {
    await expect(caseIntake({ sampleId: "missing-sample" })).rejects.toThrow("SAMPLE_NOT_FOUND");
  });

  test("throws TEXT_REQUIRED when no text, sample, or audio is provided", async () => {
    await expect(caseIntake({})).rejects.toThrow("TEXT_REQUIRED");
    await expect(caseIntake({ banglaText: "   " })).rejects.toThrow("TEXT_REQUIRED");
  });

  test("throws AUDIO_REQUIRES_AI when audio is provided without remote AI config", async () => {
    if (hasRemoteConfig()) return; // environment provides remote AI; cannot assert this branch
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
  };

  afterEach(() => {
    env.aiBaseUrl = original.aiBaseUrl;
    env.aiApiKey = original.aiApiKey;
    env.aiModel = original.aiModel;
    env.aiProvider = original.aiProvider;
  });

  function setRemoteMisconfigured() {
    env.aiProvider = "remote";
    env.aiBaseUrl = "";
    env.aiApiKey = "";
    env.aiModel = "";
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
