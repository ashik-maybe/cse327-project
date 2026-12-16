export function normalizeNFC(value: string): string {
  return value.normalize("NFC");
}

export function normalizeOptionalNFC(value: string | undefined | null): string | undefined {
  if (value === undefined || value === null) return undefined;
  return value.normalize("NFC");
}

export function normalizeSearchTerm(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.normalize("NFC").trim();
  return normalized === "" ? undefined : normalized;
}
