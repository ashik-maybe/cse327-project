import { Elysia } from "elysia";
import { authContext } from "../middleware/auth";
import { requireUser } from "../middleware/role";
import { getDashboardSummary } from "../services/dashboard.service";

export const dashboardRoute = new Elysia({ prefix: "/api/dashboard" }).use(authContext).get("/summary", ({ user }) =>
  getDashboardSummary(requireUser(user))
);
