import { describe, expect, test } from "bun:test";
import { anonymizeSchema, caseIntakeSchema, createSafetySchema } from "@campbridge/shared";
import { createCaseSchema } from "@campbridge/shared";

describe("shared form schemas", () => {
  test("case intake limits text length and accepts samples", () => {
    expect(caseIntakeSchema.safeParse({ banglaText: "x".repeat(5000) }).success).toBe(false);
    expect(caseIntakeSchema.safeParse({ sampleId: "sample-1" }).success).toBe(true);
  });

  test("case creation requires a summary and valid coordinates", () => {
    const base = { summary: "Note", category: "other", urgency: "low" };
    expect(createCaseSchema.safeParse(base).success).toBe(true);
    expect(createCaseSchema.safeParse({ ...base, summary: "" }).success).toBe(false);
    expect(createCaseSchema.safeParse({ ...base, latitude: 999 }).success).toBe(false);
  });

  test("anonymization is opt-in and safety requires a stored original", () => {
    expect(anonymizeSchema.safeParse({ text: "note" }).success).toBe(true);
    expect(
      createSafetySchema.safeParse({
        incidentType: "other",
        anonymizedDescription: "note",
        urgency: "low",
        storeOriginal: true,
      }).success
    ).toBe(false);
  });
});
