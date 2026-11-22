import { describe, expect, test } from "bun:test";
import { redactWithRegex } from "./anonymizer";

function expectRedacted(input: string) {
  const result = redactWithRegex(input);
  expect(result.count).toBeGreaterThan(0);
  expect(result.text).toContain("[REDACTED]");
  expect(result.text).not.toContain(input);
}

describe("anonymizer", () => {
  test("redacts Bangladeshi mobile numbers", () => {
    expectRedacted("call 01712345678");
  });

  test("redacts Bengali digit runs", () => {
    expectRedacted("০১৭১২৩৪৫৬৭৮");
  });

  test("redacts introduced names", () => {
    expectRedacted("My name is Karim");
    expectRedacted("আমার নাম করিম");
  });

  test("redacts spaced NID numbers", () => {
    expectRedacted("NID 1990 1234 567890");
  });

  test("leaves ordinary text untouched", () => {
    const result = redactWithRegex("The shelter roof needs repair");
    expect(result.count).toBe(0);
    expect(result.text).toBe("The shelter roof needs repair");
  });
});
