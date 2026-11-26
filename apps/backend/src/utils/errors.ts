export type KnownErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "INVALID_CREDENTIALS"
  | "INVALID_ASSIGNEE"
  | "NOT_FOUND"
  | "CSRF_REJECTED"
  | "EMAIL_ALREADY_EXISTS"
  | "CASE_CONFLICT"
  | "SAFETY_REPORT_CONFLICT";

export const KNOWN_ERRORS: Record<KnownErrorCode, { status: number; message: string }> = {
  UNAUTHORIZED: { status: 401, message: "Authentication required" },
  FORBIDDEN: { status: 403, message: "Insufficient permissions" },
  INVALID_CREDENTIALS: { status: 401, message: "Invalid credentials" },
  INVALID_ASSIGNEE: { status: 400, message: "Assignee must be a volunteer" },
  NOT_FOUND: { status: 404, message: "Not found" },
  CSRF_REJECTED: { status: 403, message: "Cross-site request rejected" },
  EMAIL_ALREADY_EXISTS: { status: 409, message: "Email is already registered" },
  CASE_CONFLICT: { status: 409, message: "Case could not be created due to a conflict" },
  SAFETY_REPORT_CONFLICT: { status: 409, message: "Safety report could not be created due to a conflict" },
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
  return Object.prototype.hasOwnProperty.call(KNOWN_ERRORS, code) ? KNOWN_ERRORS[code as KnownErrorCode] : null;
}
