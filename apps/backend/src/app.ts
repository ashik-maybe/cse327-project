import { Elysia } from "elysia";
import cors from "@elysiajs/cors";
import { ZodError } from "zod";
import { aiRoute } from "./routes/ai";
import { authRoute } from "./routes/auth";
import { oauthRoute } from "./routes/oauth";
import { healthRoute } from "./routes/health";
import { casesRoute } from "./routes/cases";
import { caseAttachmentsRoute } from "./routes/case-attachments";
import { dashboardRoute } from "./routes/dashboard";
import { safetyRoute } from "./routes/safety";
import { servicePointsRoute } from "./routes/service-points";
import { usersRoute } from "./routes/users";
import { auditLogsRoute } from "./routes/audit-logs";
import { authContext } from "./middleware/auth";
import { AppError, knownError } from "./utils/errors";
import { env } from "./env";

// Maps TypeBox ValueErrorType numbers (0-63) to the Zod-style issue codes
// the frontend localizes via validation.* keys.
function mapTypeBoxIssueCode(type: number | undefined): string {
  if (type === undefined) return "invalid_value";
  if ([52, 4, 44, 39, 25, 11].includes(type)) return "too_small";
  if ([51, 2, 43, 38, 24, 10].includes(type)) return "too_big";
  if ([49, 50, 53, 48].includes(type)) return "invalid_format";
  if ([45, 54, 41, 27, 14, 6, 46, 35, 61, 32, 62].includes(type)) return "invalid_type";
  return "invalid_value";
}

export const app = new Elysia()
  .use(cors({ origin: env.corsOrigin, credentials: true, allowedHeaders: ["content-type", "authorization"] }))
  .onRequest(({ request }) => {
    const method = request.method.toUpperCase();
    if (!["POST", "PATCH", "PUT", "DELETE"].includes(method)) return;
    const origin = request.headers.get("origin");
    // Non-browser clients (curl, server-to-server) do not send Origin.
    if (!origin) return;
    const self = new URL(request.url).origin;
    if (origin === self || origin === env.corsOrigin) return;
    throw new AppError("CSRF_REJECTED");
  })
  .use(authContext)
  .onBeforeHandle(({ request, user }) => {
    if (!user?.mustResetPassword) return;
    const { pathname } = new URL(request.url);
    const method = request.method.toUpperCase();
    const allowed =
      pathname === "/api/health" ||
      pathname === "/api/ready" ||
      (method === "GET" && pathname === "/api/auth/me") ||
      (method === "GET" && pathname === "/api/auth/oauth/google/start") ||
      (method === "GET" && pathname === "/api/auth/oauth/google/callback") ||
      (method === "GET" && pathname === "/api/auth/oauth/facebook/start") ||
      (method === "GET" && pathname === "/api/auth/oauth/facebook/callback") ||
      (method === "POST" && pathname === "/api/auth/logout") ||
      (method === "POST" && pathname === "/api/auth/reset-password");
    if (!allowed) throw new AppError("PASSWORD_RESET_REQUIRED");
  })
  .onError(({ code, error, set }) => {
    if (code === "VALIDATION") {
      set.status = 400;
      // Elysia ValidationError carries TypeBox detail in `valueError`
      // ({type: numeric ValueErrorType, path: "/field/sub"}), not `issues`.
      const valueError = (error as { valueError?: { type?: number; path?: string } }).valueError;
      const rawPath = valueError?.path ?? "";
      const field = rawPath ? rawPath.replace(/^\//, "").replaceAll("/", ".") : undefined;
      const issueCode = valueError ? mapTypeBoxIssueCode(valueError.type) : undefined;
      return {
        error: {
          message: error.message,
          code: "VALIDATION_ERROR",
          ...(field ? { field } : {}),
          ...(issueCode ? { issueCode } : {}),
        },
      };
    }
    if ((code as string) === "NOT_FOUND") {
      set.status = 404;
      return { error: { message: "Not found", code: "NOT_FOUND" } };
    }
    if ((code as string) === "PARSE") {
      set.status = 400;
      return { error: { message: "Malformed request body", code: "PARSE_ERROR" } };
    }
    if (error instanceof ZodError) {
      set.status = 400;
      const first = error.issues[0];
      const field = first?.path?.length ? first.path.join(".") : undefined;
      const issueCode = first?.code;
      return {
        error: {
          message: first?.message ?? "Invalid input",
          code: "VALIDATION_ERROR",
          ...(field ? { field } : {}),
          ...(issueCode ? { issueCode } : {}),
        },
      };
    }
    if (error instanceof AppError) {
      set.status = error.status;
      return { error: { message: error.message, code: error.code } };
    }
    if (error instanceof Error) {
      const known = knownError(error.message);
      if (known) {
        set.status = known.status;
        return { error: { message: known.message, code: error.message } };
      }
    }
    console.error("Unhandled API error", error);
    set.status = 500;
    return { error: { message: "Internal server error", code: "INTERNAL_ERROR" } };
  })
  .use(authRoute)
  .use(oauthRoute)
  .use(healthRoute)
  .use(casesRoute)
  .use(caseAttachmentsRoute)
  .use(dashboardRoute)
  .use(safetyRoute)
  .use(servicePointsRoute)
  .use(usersRoute)
  .use(auditLogsRoute)
  .use(aiRoute);
