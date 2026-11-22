import { describe, expect, test } from "bun:test";
import { detectCategory, detectUrgency, triageWithFallback } from "./fallback.provider";

describe("fallback triage", () => {
  test("a health note that mentions home stays health", () => {
    expect(detectCategory("আমার মায়ের জ্বর, বাড়িতে শুয়ে আছে")).toBe("health");
  });

  test("household does not count as a house", () => {
    expect(detectCategory("My household has no food")).toBe("food");
  });

  test("firewood is not a fire", () => {
    expect(detectUrgency("firewood for cooking")).toBe("medium");
  });

  test("follow up is not low urgency", () => {
    expect(detectUrgency("Please follow up")).toBe("medium");
  });

  test("fire in a tent is critical shelter", () => {
    expect(triageWithFallback("There is a fire in the tent")).toMatchObject({
      category: "shelter",
      urgency: "critical",
    });
  });

  test("unknown text falls back to other/medium", () => {
    expect(triageWithFallback("Nothing notable happened today")).toMatchObject({
      category: "other",
      urgency: "medium",
    });
  });
});
