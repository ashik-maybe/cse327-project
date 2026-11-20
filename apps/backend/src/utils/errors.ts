export type KnownErrorCode = "UNAUTHORIZED" | "FORBIDDEN" | "INVALID_CREDENTIALS" | "INVALID_ASSIGNEE";

export const KNOWN_ERRORS: Record<KnownErrorCode, { status: number; message: string }> = {
  UNAUTHORIZED: { status: 401, message: "Authentication required" },
  FORBIDDEN: { status: 403, message: "Insufficient permissions" },
  INVALID_CREDENTIALS: { status: 401, message: "Invalid credentials" },
  INVALID_ASSIGNEE: { status: 400, message: "Assignee must be a volunteer" },
};

export class AppError extends Error {
  readonly code: KnownErrorCode;
  readonly status: number;

  constructor(code: KnownErrorCode) {
    super(KNOWN_ERRORS[code].message);
    this.name = "AppError";
    this.code = code;
    this.status = KNOWN_ERRORS[code].status;
  }
}

export function knownError(code: string) {
  return code in KNOWN_ERRORS ? KNOWN_ERRORS[code as KnownErrorCode] : null;
}
