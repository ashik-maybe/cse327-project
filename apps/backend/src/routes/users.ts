import { Elysia } from "elysia";
import { authContext } from "../middleware/auth";
import { requireRole } from "../middleware/role";
import { listVolunteers } from "../services/user.service";

export const usersRoute = new Elysia({ prefix: "/api/users" }).use(authContext)
  .get("/volunteers", ({ user }) => {
    requireRole(user, ["team_lead"]);
    return listVolunteers();
  });
