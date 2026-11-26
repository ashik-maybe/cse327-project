import { describe, expect, test } from "bun:test";
import { audioFormat, parseJsonObject } from "./openai.provider";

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
