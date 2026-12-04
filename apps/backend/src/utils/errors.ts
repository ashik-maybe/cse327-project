export type KnownErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "INVALID_CREDENTIALS"
  | "INVALID_ASSIGNEE"
  | "NOT_FOUND"
  | "CSRF_REJECTED"
  | "EMAIL_ALREADY_EXISTS"
  | "CASE_CONFLICT"
  | "SAFETY_REPORT_CONFLICT"
  | "ATTACHMENT_NOT_FOUND"
  | "ATTACHMENT_INVALID_TYPE"
  | "ATTACHMENT_TOO_LARGE"
  | "ATTACHMENT_TOO_MANY"
  | "ATTACHMENT_REQUIRED"
  | "ACCOUNT_DISABLED"
  | "PASSWORD_RESET_REQUIRED"
  | "LAST_TEAM_LEAD"
  | "SERVICE_POINT_NAME_EXISTS";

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
  ATTACHMENT_NOT_FOUND: { status: 404, message: "Attachment not found" },
  ATTACHMENT_INVALID_TYPE: { status: 400, message: "Attachment file type is not supported" },
  ATTACHMENT_TOO_LARGE: { status: 400, message: "Attachment is too large (max 5 MB per file)" },
  ATTACHMENT_TOO_MANY: { status: 400, message: "Too many attachments for this case" },
  ATTACHMENT_REQUIRED: { status: 400, message: "Select at least one file to upload" },
  ACCOUNT_DISABLED: { status: 403, message: "Account is disabled" },
  PASSWORD_RESET_REQUIRED: { status: 403, message: "Password reset required" },
  LAST_TEAM_LEAD: { status: 400, message: "Cannot remove or disable the last active team lead" },
  SERVICE_POINT_NAME_EXISTS: { status: 409, message: "A service point with this name already exists" },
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
