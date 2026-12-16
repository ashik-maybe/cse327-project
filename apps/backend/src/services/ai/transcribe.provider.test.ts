import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { env } from "../../env";
import { transcribeAudio } from "./transcribe.provider";

describe("transcribeAudio", () => {
  const originalWhisperBaseUrl = env.whisperBaseUrl;

  afterEach(() => {
    env.whisperBaseUrl = originalWhisperBaseUrl;
  });

  function makeSpawnFake(options?: { exitCode?: number; writeOutput?: boolean; onSpawn?: (args: string[]) => void }) {
    const exitCode = options?.exitCode ?? 0;
    const writeOutput = options?.writeOutput ?? true;
    return ((args: string[]) => {
      options?.onSpawn?.(args);
      const outPath = args[args.length - 1];
      if (writeOutput) {
        // Fake ffmpeg: write a tiny "wav" payload so readFile succeeds.
        writeFileSync(outPath, Buffer.from("RIFFfakewav"));
      }
      return { exited: Promise.resolve(exitCode) } as unknown as ReturnType<typeof Bun.spawn>;
    }) as unknown as typeof Bun.spawn;
  }

  function makeFetchFake(responseBody: unknown, options?: { status?: number; onFetch?: (url: string, init?: RequestInit) => void }) {
    const status = options?.status ?? 200;
    return (async (url: string | URL | Request, init?: RequestInit) => {
      options?.onFetch?.(String(url), init);
      return new Response(JSON.stringify(responseBody), {
        status,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
  }

  test("happy path: posts normalized wav to whisper and returns trimmed transcript", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    let capturedUrl = "";
    let capturedBody: FormData | undefined;
    let capturedArgs: string[] = [];
    const fetchFn = makeFetchFake(
      { text: "  হ্যালো বিশ্ব  " },
      {
        onFetch: (url, init) => {
          capturedUrl = url;
          capturedBody = init?.body as FormData;
        },
      },
    );

    const result = await transcribeAudio("ZmFrZWF1ZGlv", "audio/webm", {
      fetchFn,
      spawnFn: makeSpawnFake({ onSpawn: (args) => { capturedArgs = args; } }),
    });

    expect(result).toBe("হ্যালো বিশ্ব");
    expect(capturedUrl).toBe("http://127.0.0.1:9999/inference");
    expect(capturedBody).toBeInstanceOf(FormData);
    const file = capturedBody?.get("file");
    expect(file).toBeInstanceOf(Blob);
    expect((file as File).name).toBe("voice.wav");
    expect((file as Blob).type).toBe("audio/wav");
    expect(capturedBody?.get("response_format")).toBe("verbose_json");
    expect(capturedBody?.get("language")).toBe("bn");
    expect(capturedArgs[0]).toBe("ffmpeg");
    expect(capturedArgs).toContain("-ar");
    expect(capturedArgs).toContain("16000");
    expect(capturedArgs).toContain("-ac");
    expect(capturedArgs).toContain("pcm_s16le");
    expect(capturedArgs[capturedArgs.length - 1]).toMatch(/campbridge-whisper-.*-16k\.wav$/);
  });

  test("segments fallback shape is joined and trimmed", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    const result = await transcribeAudio("ZmFrZQ==", "audio/wav", {
      fetchFn: makeFetchFake({ segments: [{ text: " a " }, { text: " b " }] }),
      spawnFn: makeSpawnFake(),
    });

    expect(result).toBe("a b");
  });

  test("empty text throws WHISPER_EMPTY_TRANSCRIPT", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", {
        fetchFn: makeFetchFake({ text: "   " }),
        spawnFn: makeSpawnFake(),
      }),
    ).rejects.toThrow("WHISPER_EMPTY_TRANSCRIPT");
  });

  test("fetch TypeError throws WHISPER_UNREACHABLE", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    const fetchFn = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn, spawnFn: makeSpawnFake() }),
    ).rejects.toThrow("WHISPER_UNREACHABLE");
  });

  test("HTTP 500 throws WHISPER_BAD_RESPONSE", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", {
        fetchFn: makeFetchFake({ error: "boom" }, { status: 500 }),
        spawnFn: makeSpawnFake(),
      }),
    ).rejects.toThrow("WHISPER_BAD_RESPONSE");
  });

  test("spawn exit nonzero throws WHISPER_FFMPEG_FAILED", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", {
        fetchFn: makeFetchFake({ text: "ok" }),
        spawnFn: makeSpawnFake({ exitCode: 1, writeOutput: false }),
      }),
    ).rejects.toThrow("WHISPER_FFMPEG_FAILED");
  });

  test("unsupported mime throws AUDIO_FORMAT_UNSUPPORTED", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    await expect(
      transcribeAudio("ZmFrZQ==", "audio/flac", {
        fetchFn: makeFetchFake({ text: "ok" }),
        spawnFn: makeSpawnFake(),
      }),
    ).rejects.toThrow("AUDIO_FORMAT_UNSUPPORTED");
  });

  test("silent segments (high no_speech_prob) are treated as empty despite text", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";
    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", {
        fetchFn: makeFetchFake({ text: "হ্যালো", segments: [{ text: "হ্যালো", no_speech_prob: 0.97 }] }),
        spawnFn: makeSpawnFake(),
      }),
    ).rejects.toThrow("WHISPER_EMPTY_TRANSCRIPT");
  });

  test("mixed segments (one low no_speech_prob) are not gated", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";
    const result = await transcribeAudio("ZmFrZQ==", "audio/wav", {
      fetchFn: makeFetchFake({ text: "হ্যালো", segments: [{ text: "হ্যালো", no_speech_prob: 0.1 }] }),
      spawnFn: makeSpawnFake(),
    });
    expect(result).toBe("হ্যালো");
  });

  test("spawn throw maps to WHISPER_FFMPEG_FAILED", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";
    const spawnFn = (() => { throw new Error("spawn ffmpeg ENOENT"); }) as unknown as typeof Bun.spawn;
    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn: makeFetchFake({ text: "ok" }), spawnFn }),
    ).rejects.toThrow("WHISPER_FFMPEG_FAILED");
  });

  test("invalid JSON body maps to WHISPER_BAD_RESPONSE", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";
    const fetchFn = (async () => new Response("not-json{", { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn, spawnFn: makeSpawnFake() }),
    ).rejects.toThrow("WHISPER_BAD_RESPONSE");
  });

  test("transcription and result.text shapes are parsed", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";
    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn: makeFetchFake({ transcription: " alpha " }), spawnFn: makeSpawnFake() }),
    ).resolves.toBe("alpha");
    await expect(
      transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn: makeFetchFake({ result: { text: " beta " } }), spawnFn: makeSpawnFake() }),
    ).resolves.toBe("beta");
  });

  test("concurrency: second fetch starts only after first resolves", async () => {
    env.whisperBaseUrl = "http://127.0.0.1:9999";

    const events: string[] = [];

    let resolveFirstFetch!: (value: Response) => void;
    const firstFetchBlocked = new Promise<Response>((resolve) => {
      resolveFirstFetch = resolve;
    });

    let fetchCall = 0;
    const fetchFn = (async () => {
      fetchCall += 1;
      const n = fetchCall;
      events.push(`fetch-start-${n}`);
      if (n === 1) {
        const res = await firstFetchBlocked;
        events.push(`fetch-end-${n}`);
        return res;
      }
      events.push(`fetch-end-${n}`);
      return new Response(JSON.stringify({ text: `t${n}` }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const p1 = transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn, spawnFn: makeSpawnFake() });
    const p2 = transcribeAudio("ZmFrZQ==", "audio/wav", { fetchFn, spawnFn: makeSpawnFake() });

    // Let microtasks run so first call can reach fetch.
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toEqual(["fetch-start-1"]);

    resolveFirstFetch(
      new Response(JSON.stringify({ text: "t1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe("t1");
    expect(r2).toBe("t2");
    expect(events).toEqual(["fetch-start-1", "fetch-end-1", "fetch-start-2", "fetch-end-2"]);
  });
});
