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
  safetyStatusSchema,
  updateCaseSchema,
  updateSafetySchema,
} from "@campbridge/shared";
import { safetyReports } from "../db/schema";

const keys = <T extends Record<string, string>>(obj: T) => Object.keys(obj).sort();
const sorted = (arr: readonly string[]) => [...arr].sort();

describe("contract drift guards", () => {
  test("safety incident types are identical across shared enum, Zod schema, and DB", () => {
    const base = (createSafetySchema as any).innerType();
    const schemaValues = sorted(base.shape.incidentType.options as readonly string[]);
    expect(schemaValues).toEqual(keys(SAFETY_TYPES));
    expect(sorted(safetyReports.incidentType.enumValues as unknown as readonly string[])).toEqual(schemaValues);
  });

  test("safety statuses are identical across shared enum, Zod schemas, and DB", () => {
    const expected = keys(SAFETY_STATUSES);
    expect(sorted(safetyStatusSchema.options as readonly string[])).toEqual(expected);
    expect(sorted(((updateSafetySchema as any).innerType().shape.status as any).unwrap().options as readonly string[])).toEqual(expected);
    expect(sorted(safetyReports.status.enumValues as unknown as readonly string[])).toEqual(expected);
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
  });
});
