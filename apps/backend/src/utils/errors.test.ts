import { describe, expect, test } from "bun:test";
import { AppError, knownError } from "./errors";

describe("error mapping", () => {
  test("maps known conflict codes to controlled 409 responses", () => {
    expect(knownError("CASE_CONFLICT")).toEqual({
      status: 409,
      message: "Case could not be created due to a conflict",
    });
    expect(knownError("SAFETY_REPORT_CONFLICT")).toEqual({
      status: 409,
      message: "Safety report could not be created due to a conflict",
    });
  });

  test("AppError carries status/code for controlled responses", () => {
    const err = new AppError("CASE_CONFLICT");
    expect(err.status).toBe(409);
    expect(err.code).toBe("CASE_CONFLICT");
    expect(err.message).toBe("Case could not be created due to a conflict");
  });
});
