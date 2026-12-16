import { describe, expect, test } from "bun:test";
import { hash } from "./password";

describe("password hashing byte limit", () => {
  test("rejects passwords longer than 72 UTF-8 bytes", async () => {
    await expect(hash("x".repeat(73))).rejects.toThrow(/72 UTF-8 bytes/);
  });

  test("rejects multibyte passwords whose character count is under 72 but byte count is over", async () => {
    // "ব" is 3 UTF-8 bytes: 25 characters = 75 bytes.
    const password = "ব".repeat(25);
    expect(new TextEncoder().encode(password).byteLength).toBe(75);
    await expect(hash(password)).rejects.toThrow(/72 UTF-8 bytes/);
  });

  test("accepts a password exactly 72 bytes long", async () => {
    const digest = await hash("x".repeat(72));
    expect(digest).toBeString();
    expect(digest.length).toBeGreaterThan(0);
  });
});
