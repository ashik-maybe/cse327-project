import { Elysia, t } from "elysia";
import { z } from "zod";
import { authContext } from "../middleware/auth";
import { requireRole } from "../middleware/role";
import { listAuditLogs } from "../services/audit.service";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const auditLogsRoute = new Elysia({ prefix: "/api/audit-logs" }).use(authContext).get(
  "/",
  ({ query, user }) => {
    requireRole(user, ["team_lead"]);
    const { limit } = querySchema.parse(query);
    return listAuditLogs(limit ?? 100);
  },
  { query: t.Object({ limit: t.Optional(t.Numeric()) }) },
);
