import { describe, expect, test } from "bun:test";
import { parseJsonObject } from "./openai.provider";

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
