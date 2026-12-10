import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unlink, writeFile, readFile } from "node:fs/promises";
import { env } from "../../env";
import { audioFormat } from "./openai.provider";

export const WHISPER_TIMEOUT_MS = 120_000;
/** Segments at/above this no-speech probability are treated as silence
 * (whisper hallucinates text on non-speech; verbose_json exposes it). */
export const WHISPER_NO_SPEECH_THRESHOLD = 0.9;

export function hasWhisperConfig(): boolean {
  return Boolean(env.whisperBaseUrl);
}

type TranscribeDeps = {
  fetchFn?: typeof fetch;
  spawnFn?: typeof Bun.spawn;
};

let queue: Promise<void> = Promise.resolve();

export function transcribeAudio(
  audioBase64: string,
  mimeType: string,
  deps: TranscribeDeps = {},
): Promise<string> {
  const run = queue.then(
    () => doTranscribe(audioBase64, mimeType, deps),
    () => doTranscribe(audioBase64, mimeType, deps),
  );
  // Keep the queue alive regardless of success/failure.
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function doTranscribe(
  audioBase64: string,
  mimeType: string,
  deps: TranscribeDeps,
): Promise<string> {
  const format = audioFormat(mimeType);
  if (!format) throw new Error("AUDIO_FORMAT_UNSUPPORTED");

  const fetchFn = deps.fetchFn ?? fetch;
  const spawnFn = deps.spawnFn ?? Bun.spawn;

  const id = randomUUID();
  const inPath = join(tmpdir(), `campbridge-whisper-${id}-in.${format}`);
  const outPath = join(tmpdir(), `campbridge-whisper-${id}-16k.wav`);

  try {
    const inputBytes = Buffer.from(audioBase64, "base64");
    await writeFile(inPath, inputBytes);

    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = spawnFn(["ffmpeg", "-y", "-i", inPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", outPath], {
        stdout: "ignore",
        stderr: "ignore",
      });
    } catch {
      throw new Error("WHISPER_FFMPEG_FAILED");
    }

    // Bound the ffmpeg stage too — a hung converter must not stall the
    // single-concurrency queue forever (only the fetch stage had a timeout).
    let ffmpegTimer: ReturnType<typeof setTimeout> | undefined;
    const exitCode = await Promise.race([
      proc.exited,
      new Promise<never>((_, reject) => {
        ffmpegTimer = setTimeout(() => {
          try {
            proc.kill();
          } catch {
            // already exited
          }
          reject(new Error("WHISPER_FFMPEG_FAILED"));
        }, WHISPER_TIMEOUT_MS);
      }),
    ])
      .catch((error) => {
        if (error instanceof Error && error.message === "WHISPER_FFMPEG_FAILED") throw error;
        throw new Error("WHISPER_FFMPEG_FAILED");
      })
      .finally(() => {
        if (ffmpegTimer) clearTimeout(ffmpegTimer);
      });
    if (exitCode !== 0) {
      throw new Error("WHISPER_FFMPEG_FAILED");
    }

    const wavBytes = await readFile(outPath).catch(() => {
      throw new Error("WHISPER_FFMPEG_FAILED");
    });

    const form = new FormData();
    const file = new Blob([wavBytes], { type: "audio/wav" });
    form.append("file", file, "voice.wav");
    form.append("response_format", "verbose_json");
    form.append("language", "bn");

    let res: Response;
    try {
      res = await fetchFn(`${env.whisperBaseUrl}/inference`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(WHISPER_TIMEOUT_MS),
      });
    } catch {
      // Timeout, abort, DNS/connect, and other fetch failures all mean the
      // local whisper service could not be reached/completed in time.
      throw new Error("WHISPER_UNREACHABLE");
    }

    if (!res.ok) {
      throw new Error("WHISPER_BAD_RESPONSE");
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new Error("WHISPER_BAD_RESPONSE");
    }

    const transcript = extractTranscript(data);
    if (!transcript) {
      throw new Error("WHISPER_EMPTY_TRANSCRIPT");
    }
    return transcript;
  } finally {
    await Promise.allSettled([unlink(inPath), unlink(outPath)]);
  }
}

function extractTranscript(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const obj = data as Record<string, unknown>;

  const segments = Array.isArray(obj.segments)
    ? obj.segments.filter((seg): seg is Record<string, unknown> => !!seg && typeof seg === "object")
    : [];

  // Silence hallucination guard: whisper invents text on non-speech; with
  // verbose_json every segment carries no_speech_prob — if ALL segments
  // look like silence, treat the transcript as empty regardless of text.
  if (
    segments.length > 0 &&
    segments.every(
      (seg) => typeof seg.no_speech_prob === "number" && seg.no_speech_prob >= WHISPER_NO_SPEECH_THRESHOLD,
    )
  ) {
    return "";
  }

  for (const key of ["text", "transcription"] as const) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }

  const result = obj.result;
  if (result && typeof result === "object") {
    const text = (result as Record<string, unknown>).text;
    if (typeof text === "string" && text.trim()) return text.trim();
  }

  if (segments.length > 0) {
    const joined = segments
      .map((seg) => (typeof seg.text === "string" ? seg.text.trim() : ""))
      .filter(Boolean)
      .join(" ")
      .trim();
    if (joined) return joined;
  }

  return "";
}
