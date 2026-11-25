import { describe, expect, test } from "bun:test";
import { newId } from "../lib/offline";

describe("offline queue identifiers", () => {
  test("newId always returns a usable non-empty id", () => {
    const first = newId();
    const second = newId();
    expect(first.length).toBeGreaterThan(0);
    expect(second.length).toBeGreaterThan(0);
    expect(first).not.toBe(second);
  });
});
