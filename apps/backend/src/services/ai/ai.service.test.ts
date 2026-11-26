import { describe, expect, test } from "bun:test";
import { caseIntake } from "./ai.service";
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
