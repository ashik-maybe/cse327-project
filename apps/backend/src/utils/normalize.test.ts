import { describe, expect, test } from "bun:test";
import { normalizeNFC, normalizeOptionalNFC, normalizeSearchTerm } from "./normalize";

describe("normalizeNFC", () => {
  test("normalizes decomposed Bengali nukta to composed form", () => {
    const composed = "\u09DF"; // BENGALI LETTER YYA (য়)
    const decomposed = "\u09AF\u09BC"; // YA (য) + NUKTA (়)

    // Sanity: the two inputs are different byte/codepoint sequences.
    expect(composed).not.toBe(decomposed);
    expect([...decomposed].map((c) => c.codePointAt(0))).toEqual([0x09af, 0x09bc]);
    expect([...composed].map((c) => c.codePointAt(0))).toEqual([0x09df]);

    const normalizedComposed = normalizeNFC(composed);
    const normalizedDecomposed = normalizeNFC(decomposed);

    // Both NFC-equal; NFC form for this Bengali nukta pair is YA+NUKTA.
    expect(normalizedDecomposed).toBe(normalizedComposed);
    expect([...normalizedDecomposed].map((c) => c.codePointAt(0))).toEqual([0x09af, 0x09bc]);
    expect([...normalizedComposed].map((c) => c.codePointAt(0))).toEqual([0x09af, 0x09bc]);
  });
});

describe("normalizeOptionalNFC", () => {
  test("passes through null and undefined as undefined", () => {
    expect(normalizeOptionalNFC(undefined)).toBeUndefined();
    expect(normalizeOptionalNFC(null)).toBeUndefined();
  });

  test("normalizes string values", () => {
    const decomposed = "\u09AF\u09BC";
    const composed = "\u09DF";
    // Both normalize to the same NFC form (YA+NUKTA) for this pair.
    expect(normalizeOptionalNFC(decomposed)).toBe(normalizeOptionalNFC(composed));
    expect(normalizeOptionalNFC(composed)).toBe(decomposed.normalize("NFC"));
  });
});

describe("normalizeSearchTerm", () => {
  test("trims and normalizes", () => {
    const decomposed = "  \u09AF\u09BC  ";
    const composed = "\u09DF";
    expect(normalizeSearchTerm(decomposed)).toBe(normalizeSearchTerm(composed));
    expect(normalizeSearchTerm(composed)).toBe("\u09AF\u09BC");
  });

  test("returns undefined for undefined or empty/whitespace", () => {
    expect(normalizeSearchTerm(undefined)).toBeUndefined();
    expect(normalizeSearchTerm("")).toBeUndefined();
    expect(normalizeSearchTerm("   ")).toBeUndefined();
  });
});
