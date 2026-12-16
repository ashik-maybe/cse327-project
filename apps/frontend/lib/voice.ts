/**
 * Browser voice-capture helpers for case intake audio.
 *
 * Notes:
 * - Backend accepts common browser audio formats for AI intake
 *   (wav/mp3/webm/ogg/mp4/m4a; see apps/backend/src/services/ai/openai.provider.ts).
 * - Shared schema limit: audioBase64 max 700_000 chars
 *   (packages/shared/src/schemas/ai.ts).
 * - UI should still check `isBackendAcceptedAudioMimeType` before uploading.
 */

export const MAX_AUDIO_BASE64_CHARS = 700_000;

export const DEFAULT_MAX_RECORDING_MS = 5 * 60 * 1000;

export const BACKEND_ACCEPTED_AUDIO_MIME_TYPES = [
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "video/mp4",
] as const;

export type BackendAcceptedAudioMimeType =
  (typeof BACKEND_ACCEPTED_AUDIO_MIME_TYPES)[number];

/**
 * Ordered MediaRecorder mime preferences. Includes backend-accepted formats
 * first, then common browser formats so recording can still work when the
 * browser cannot produce wav/mp3 (caller must gate upload by backend support).
 */
export const PREFERRED_RECORDING_MIME_TYPES = [
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
] as const;

export type VoiceCaptureResult = {
  blob: Blob;
  base64: string;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
};

export type VoiceRecorderOptions = {
  /** Max allowed base64 length (default: MAX_AUDIO_BASE64_CHARS). */
  maxBase64Chars?: number;
  /** Max recording duration in ms (default: DEFAULT_MAX_RECORDING_MS). */
  maxDurationMs?: number;
  /** Ordered mime preferences passed to MediaRecorder support detection. */
  preferredMimeTypes?: readonly string[];
  /**
   * Called once when a recording completes (manual stop or auto-stop) or fails
   * after starting. Not called when `cancel()` is used.
   */
  onFinished?: (
    outcome:
      | { ok: true; result: VoiceCaptureResult }
      | { ok: false; error: unknown },
  ) => void;
};

export type VoiceRecorderState = "idle" | "recording" | "stopping";

export type VoiceRecorder = {
  start(): Promise<void>;
  stop(): Promise<VoiceCaptureResult>;
  cancel(): void;
  getState(): VoiceRecorderState;
  getMimeType(): string | null;
  getStream(): MediaStream | null;
};

export class VoiceCaptureError extends Error {
  code:
    | "UNSUPPORTED"
    | "PERMISSION_DENIED"
    | "ALREADY_RECORDING"
    | "NOT_RECORDING"
    | "NO_AUDIO"
    | "TOO_LARGE"
    | "TOO_LONG"
    | "RECORDING_FAILED";

  constructor(
    code: VoiceCaptureError["code"],
    message: string,
  ) {
    super(message);
    this.name = "VoiceCaptureError";
    this.code = code;
  }
}

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function canRecordAudio(): boolean {
  if (!hasWindow()) return false;
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  return Boolean(
    nav?.mediaDevices &&
      typeof nav.mediaDevices.getUserMedia === "function" &&
      typeof MediaRecorder !== "undefined",
  );
}

function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

export function isBackendAcceptedAudioMimeType(mimeType: string): boolean {
  const normalized = normalizeMimeType(mimeType);
  return (BACKEND_ACCEPTED_AUDIO_MIME_TYPES as readonly string[]).includes(
    normalized,
  );
}

/**
 * Pick the first supported MediaRecorder mime type from `preferences`.
 * Returns null when MediaRecorder is unavailable or no preference is supported.
 */
export function pickSupportedRecordingMimeType(
  preferences: readonly string[] = PREFERRED_RECORDING_MIME_TYPES,
): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  if (typeof MediaRecorder.isTypeSupported !== "function") return null;
  for (const mimeType of preferences) {
    if (MediaRecorder.isTypeSupported(mimeType)) return mimeType;
  }
  return null;
}

/**
 * Pick a recording mime type that is both MediaRecorder-supported and accepted
 * by the current backend. Returns null when no such type exists (common).
 */
export function pickBackendCompatibleRecordingMimeType(
  preferences: readonly string[] = PREFERRED_RECORDING_MIME_TYPES,
): string | null {
  return pickSupportedRecordingMimeType(
    preferences.filter((mimeType) => isBackendAcceptedAudioMimeType(mimeType)),
  );
}

/** Base64 char length for a byte count (no padding-trimming assumptions). */
export function estimateBase64CharLength(byteLength: number): number {
  if (!Number.isFinite(byteLength) || byteLength <= 0) return 0;
  return Math.ceil(byteLength / 3) * 4;
}

export function exceedsBase64Limit(
  byteLength: number,
  maxBase64Chars: number = MAX_AUDIO_BASE64_CHARS,
): boolean {
  return estimateBase64CharLength(byteLength) > maxBase64Chars;
}

export function audioBase64Chars(base64: string): number {
  return base64.length;
}

export function isAudioBase64WithinLimit(
  base64: string,
  maxBase64Chars: number = MAX_AUDIO_BASE64_CHARS,
): boolean {
  return audioBase64Chars(base64) <= maxBase64Chars;
}

/**
 * Convert a Blob to a raw base64 string (no `data:` prefix).
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === "undefined") {
      reject(new VoiceCaptureError("UNSUPPORTED", "FileReader is not available"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new VoiceCaptureError("RECORDING_FAILED", "Failed to read audio data"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new VoiceCaptureError("RECORDING_FAILED", "Unexpected audio data format"));
        return;
      }
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore track stop errors during cleanup
    }
  }
}

export function createVoiceRecorder(
  options: VoiceRecorderOptions = {},
): VoiceRecorder {
  const maxBase64Chars = options.maxBase64Chars ?? MAX_AUDIO_BASE64_CHARS;
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_RECORDING_MS;
  const preferredMimeTypes =
    options.preferredMimeTypes ?? PREFERRED_RECORDING_MIME_TYPES;
  const onFinished = options.onFinished;

  let state: VoiceRecorderState = "idle";
  let mediaRecorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let chunks: BlobPart[] = [];
  let startedAt = 0;
  let mimeType: string | null = null;
  let stopTimeout: ReturnType<typeof setTimeout> | null = null;
  let completionResolve: ((value: VoiceCaptureResult) => void) | null = null;
  let completionReject: ((reason: unknown) => void) | null = null;
  let completionPromise: Promise<VoiceCaptureResult> | null = null;
  let terminalError: unknown = null;
  let suppressOnFinished = false;

  const clearStopTimeout = () => {
    if (stopTimeout !== null) {
      clearTimeout(stopTimeout);
      stopTimeout = null;
    }
  };

  const cleanup = () => {
    clearStopTimeout();
    if (mediaRecorder) {
      mediaRecorder.ondataavailable = null;
      mediaRecorder.onerror = null;
      mediaRecorder.onstop = null;
    }
    stopStream(stream);
    stream = null;
    mediaRecorder = null;
    chunks = [];
    startedAt = 0;
    mimeType = null;
    state = "idle";
    completionResolve = null;
    completionReject = null;
    completionPromise = null;
  };

  const settleSuccess = (result: VoiceCaptureResult) => {
    const resolve = completionResolve;
    const notify = !suppressOnFinished;
    suppressOnFinished = false;
    cleanup();
    resolve?.(result);
    if (notify) onFinished?.({ ok: true, result });
  };

  const settleError = (err: unknown) => {
    terminalError = err;
    const reject = completionReject;
    const notify = !suppressOnFinished;
    suppressOnFinished = false;
    cleanup();
    reject?.(err);
    if (notify) onFinished?.({ ok: false, error: err });
  };

  return {
    getState() {
      return state;
    },
    getMimeType() {
      return mimeType;
    },
    getStream() {
      return stream;
    },

    async start(): Promise<void> {
      if (state !== "idle") {
        throw new VoiceCaptureError("ALREADY_RECORDING", "Recording is already active");
      }
      if (!canRecordAudio()) {
        throw new VoiceCaptureError(
          "UNSUPPORTED",
          "Audio recording is not supported in this browser",
        );
      }

      mimeType = pickSupportedRecordingMimeType(preferredMimeTypes);

      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        cleanup();
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "SecurityError") {
          throw new VoiceCaptureError(
            "PERMISSION_DENIED",
            "Microphone permission was denied",
          );
        }
        throw new VoiceCaptureError(
          "UNSUPPORTED",
          "Microphone is not available",
        );
      }

      try {
        mediaRecorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not start recorder";
        cleanup();
        throw new VoiceCaptureError("UNSUPPORTED", message);
      }

      // Some browsers ignore requested mimeType; prefer the recorder's actual type.
      mimeType = mediaRecorder.mimeType || mimeType;

      chunks = [];
      startedAt = Date.now();
      terminalError = null;
      completionPromise = new Promise<VoiceCaptureResult>((resolve, reject) => {
        completionResolve = resolve;
        completionReject = reject;
      });
      // Auto-stop/cancel may settle without an external awaiter; prevent unhandled rejections.
      void completionPromise.catch(() => undefined);
      state = "recording";

      mediaRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };

      mediaRecorder.onerror = () => {
        if (state === "recording" || state === "stopping") {
          settleError(new VoiceCaptureError("RECORDING_FAILED", "Audio recording failed"));
        }
      };

      mediaRecorder.onstop = async () => {
        if (state !== "stopping") {
          // stopped externally/cancel race; ensure cleanup
          settleError(new VoiceCaptureError("RECORDING_FAILED", "Recording stopped unexpectedly"));
          return;
        }
        clearStopTimeout();
        const durationMs = startedAt ? Math.max(0, Date.now() - startedAt) : 0;
        const actualMimeType = mediaRecorder?.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: actualMimeType });

        try {
          if (blob.size <= 0) {
            throw new VoiceCaptureError("NO_AUDIO", "No audio was recorded");
          }
          if (durationMs > maxDurationMs) {
            throw new VoiceCaptureError(
              "TOO_LONG",
              `Recording is too long (max ${Math.round(maxDurationMs / 1000)}s)`,
            );
          }
          if (exceedsBase64Limit(blob.size, maxBase64Chars)) {
            throw new VoiceCaptureError(
              "TOO_LARGE",
              "Recording is too large to upload",
            );
          }

          const base64 = await blobToBase64(blob);
          if (!isAudioBase64WithinLimit(base64, maxBase64Chars)) {
            throw new VoiceCaptureError("TOO_LARGE", "Recording is too large to upload");
          }

          const result: VoiceCaptureResult = {
            blob,
            base64,
            mimeType: actualMimeType,
            durationMs,
            sizeBytes: blob.size,
          };
          settleSuccess(result);
        } catch (err) {
          settleError(err);
        }
      };

      try {
        mediaRecorder.start();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not start recording";
        cleanup();
        throw new VoiceCaptureError("RECORDING_FAILED", message);
      }

      // Auto-stop at max duration to avoid unbounded recordings.
      stopTimeout = setTimeout(() => {
        if (state === "recording") {
          try {
            state = "stopping";
            mediaRecorder?.stop();
          } catch {
            settleError(new VoiceCaptureError("RECORDING_FAILED", "Failed to stop recording"));
          }
        }
      }, maxDurationMs);
    },

    stop(): Promise<VoiceCaptureResult> {
      if (state === "stopping" && completionPromise) {
        return completionPromise;
      }
      if (state !== "recording" || !mediaRecorder || !completionPromise) {
        if (terminalError) {
          const err = terminalError;
          terminalError = null;
          return Promise.reject(err);
        }
        return Promise.reject(
          new VoiceCaptureError("NOT_RECORDING", "No active recording to stop"),
        );
      }
      if (mediaRecorder.state === "inactive") {
        settleError(new VoiceCaptureError("NOT_RECORDING", "Recorder is not active"));
        return completionPromise;
      }

      state = "stopping";
      clearStopTimeout();

      try {
        mediaRecorder.stop();
      } catch (err) {
        settleError(
          err instanceof Error
            ? new VoiceCaptureError("RECORDING_FAILED", err.message)
            : new VoiceCaptureError("RECORDING_FAILED", "Failed to stop recording"),
        );
      }
      return completionPromise;
    },

    cancel(): void {
      if (state === "idle") return;
      suppressOnFinished = true;
      const recorder = mediaRecorder;
      // Prevent onstop from resolving as a successful capture.
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        if (recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            // ignore
          }
        }
      }
      settleError(new VoiceCaptureError("RECORDING_FAILED", "Recording cancelled"));
    },
  };
}
