import { afterEach, describe, expect, test } from "bun:test";
import {
  BACKEND_ACCEPTED_AUDIO_MIME_TYPES,
  DEFAULT_MAX_RECORDING_MS,
  MAX_AUDIO_BASE64_CHARS,
  PREFERRED_RECORDING_MIME_TYPES,
  audioBase64Chars,
  canRecordAudio,
  estimateBase64CharLength,
  exceedsBase64Limit,
  isAudioBase64WithinLimit,
  isBackendAcceptedAudioMimeType,
  pickBackendCompatibleRecordingMimeType,
  pickSupportedRecordingMimeType,
} from "../lib/voice";

const originalNavigator = globalThis.navigator;
const originalMediaRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
const originalWindow = (globalThis as { window?: unknown }).window;

function setGlobal(name: "navigator" | "window" | "MediaRecorder", value: unknown) {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  setGlobal("navigator", originalNavigator);
  setGlobal("window", originalWindow);
  setGlobal("MediaRecorder", originalMediaRecorder);
});

describe("voice constants", () => {
  test("matches shared/backend audio limits and accepted types", () => {
    expect(MAX_AUDIO_BASE64_CHARS).toBe(700_000);
    expect(DEFAULT_MAX_RECORDING_MS).toBe(300_000);
    expect(BACKEND_ACCEPTED_AUDIO_MIME_TYPES).toContain("audio/wav");
    expect(BACKEND_ACCEPTED_AUDIO_MIME_TYPES).toContain("audio/mpeg");
    expect(BACKEND_ACCEPTED_AUDIO_MIME_TYPES).toContain("audio/mp3");
    expect(BACKEND_ACCEPTED_AUDIO_MIME_TYPES).toContain("audio/webm");
    expect(BACKEND_ACCEPTED_AUDIO_MIME_TYPES).toContain("audio/ogg");
  });

  test("preferred recording types include backend-accepted and common browser formats", () => {
    expect(PREFERRED_RECORDING_MIME_TYPES[0]).toBe("audio/wav");
    expect(PREFERRED_RECORDING_MIME_TYPES).toContain("audio/webm;codecs=opus");
    expect(PREFERRED_RECORDING_MIME_TYPES).toContain("audio/ogg");
  });
});

describe("isBackendAcceptedAudioMimeType", () => {
  test("accepts backend-compatible mime types case-insensitively", () => {
    expect(isBackendAcceptedAudioMimeType("audio/wav")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("audio/mpeg")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("audio/mp3")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("AUDIO/WAV")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("audio/wav;codecs=1")).toBe(true);
  });

  test("accepts common browser-recorded formats now supported by backend", () => {
    expect(isBackendAcceptedAudioMimeType("audio/webm")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("audio/webm;codecs=opus")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("audio/ogg")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("audio/mp4")).toBe(true);
    expect(isBackendAcceptedAudioMimeType("video/mp4")).toBe(true);
  });

  test("rejects unsupported/empty formats", () => {
    expect(isBackendAcceptedAudioMimeType("audio/flac")).toBe(false);
    expect(isBackendAcceptedAudioMimeType("")).toBe(false);
  });
});

describe("base64 size guards", () => {
  test("estimates base64 char length from bytes", () => {
    expect(estimateBase64CharLength(0)).toBe(0);
    expect(estimateBase64CharLength(1)).toBe(4);
    expect(estimateBase64CharLength(2)).toBe(4);
    expect(estimateBase64CharLength(3)).toBe(4);
    expect(estimateBase64CharLength(4)).toBe(8);
  });

  test("detects when audio would exceed backend base64 limit", () => {
    expect(exceedsBase64Limit(10)).toBe(false);
    expect(exceedsBase64Limit(525_000)).toBe(false); // 700000 chars
    expect(exceedsBase64Limit(525_001)).toBe(true);
    expect(exceedsBase64Limit(100, 8)).toBe(true);
  });

  test("checks actual base64 string length", () => {
    expect(audioBase64Chars("abcd")).toBe(4);
    expect(isAudioBase64WithinLimit("a".repeat(700_000))).toBe(true);
    expect(isAudioBase64WithinLimit("a".repeat(700_001))).toBe(false);
  });
});

describe("pickSupportedRecordingMimeType", () => {
  test("returns null when MediaRecorder is unavailable", () => {
    setGlobal("MediaRecorder", undefined);
    expect(pickSupportedRecordingMimeType()).toBeNull();
  });

  test("returns the first supported preferred mime type", () => {
    setGlobal("MediaRecorder", {
      isTypeSupported: (mime: string) => mime === "audio/webm;codecs=opus" || mime === "audio/webm",
    });
    expect(pickSupportedRecordingMimeType()).toBe("audio/webm;codecs=opus");
  });

  test("can use a custom preference list", () => {
    setGlobal("MediaRecorder", {
      isTypeSupported: (mime: string) => mime === "audio/ogg",
    });
    expect(pickSupportedRecordingMimeType(["audio/mp4", "audio/ogg"])).toBe("audio/ogg");
    expect(pickSupportedRecordingMimeType(["audio/mp4"])).toBeNull();
  });
});

describe("pickBackendCompatibleRecordingMimeType", () => {
  test("returns a common browser-recorded format when backend accepts it", () => {
    setGlobal("MediaRecorder", {
      isTypeSupported: (mime: string) => mime.startsWith("audio/webm") || mime === "audio/ogg",
    });
    expect(pickBackendCompatibleRecordingMimeType()).toBe("audio/webm;codecs=opus");
  });

  test("returns a supported backend-accepted format when available", () => {
    setGlobal("MediaRecorder", {
      isTypeSupported: (mime: string) => mime === "audio/mpeg",
    });
    expect(pickBackendCompatibleRecordingMimeType()).toBe("audio/mpeg");
  });
});

describe("canRecordAudio", () => {
  test("returns false when browser APIs are missing", () => {
    setGlobal("window", undefined);
    expect(canRecordAudio()).toBe(false);
  });

  test("returns false when getUserMedia is unavailable", () => {
    setGlobal("window", {});
    setGlobal("navigator", {});
    setGlobal("MediaRecorder", class {});
    expect(canRecordAudio()).toBe(false);
  });

  test("returns true when required APIs exist", () => {
    setGlobal("window", {});
    setGlobal("navigator", { mediaDevices: { getUserMedia: async () => null } });
    setGlobal("MediaRecorder", class {});
    expect(canRecordAudio()).toBe(true);
  });
});
