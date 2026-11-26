import { describe, expect, test } from "bun:test";
import {
  CASE_CATEGORIES,
  CASE_STATUSES,
  CASE_URGENCIES,
  ROLES,
  SAFETY_STATUSES,
  SAFETY_TYPES,
  SERVICE_CATEGORIES,
  createCaseSchema,
  createSafetySchema,
  createServicePointSchema,
  updateCaseSchema,
} from "@campbridge/shared";

const keys = <T extends Record<string, string>>(obj: T) => Object.keys(obj).sort();
const sorted = (arr: readonly string[]) => [...arr].sort();

describe("contract drift guards", () => {
  test("safety schema incidentType stays within shared SAFETY_TYPES", () => {
    const base = (createSafetySchema as any).innerType();
    const schemaValues = sorted(base.shape.incidentType.options as readonly string[]);
    const sharedValues = keys(SAFETY_TYPES);
    // Schema/DB may support a subset, but must never invent values outside the shared contract.
    for (const value of schemaValues) {
      expect(sharedValues).toContain(value);
    }
    expect(schemaValues.length).toBeGreaterThan(0);
  });

  test("service point categories align with shared SERVICE_CATEGORIES", () => {
    const schemaValues = sorted(createServicePointSchema.shape.category.options as readonly string[]);
    expect(schemaValues).toEqual(keys(SERVICE_CATEGORIES));
  });

  test("case enums align with shared contracts", () => {
    expect(sorted(createCaseSchema.shape.category.options as readonly string[])).toEqual(keys(CASE_CATEGORIES));
    expect(sorted(createCaseSchema.shape.urgency.options as readonly string[])).toEqual(keys(CASE_URGENCIES));
    const createStatus: any = (createCaseSchema.shape.status as any).unwrap();
    expect(sorted(createStatus.options as readonly string[])).toEqual(keys(CASE_STATUSES));
    const statusEnum: any = (updateCaseSchema.shape.status as any).unwrap();
    expect(sorted(statusEnum.options as readonly string[])).toEqual(keys(CASE_STATUSES));
  });

  test("roles are stable shared contract values", () => {
    expect(keys(ROLES)).toEqual(["team_lead", "volunteer"]);
    expect(keys(SAFETY_STATUSES)).toEqual(["acknowledged", "new", "resolved"]);
  });
});
