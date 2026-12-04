import { and, count, eq, gt, isNull, lt, ne, or, isNotNull } from "drizzle-orm";
import { dbClient } from "../db/client";
import { cases, safetyReports } from "../db/schema";

const staleSince = () => new Date(Date.now() - 72 * 60 * 60 * 1000);
const recentSince = () => new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

export async function getDashboardSummary(user: { id: string; role: string }) {
  const visibility =
    user.role === "team_lead"
      ? undefined
      : or(eq(cases.createdBy, user.id), eq(cases.assignedTo, user.id));
  const highUrgency = await dbClient
    .select({ total: count() })
    .from(cases)
    .where(
      and(
        visibility,
        or(eq(cases.urgency, "high"), eq(cases.urgency, "critical")),
        ne(cases.status, "resolved")
      )
    );
  const stale = await dbClient
    .select({ total: count() })
    .from(cases)
    .where(and(visibility, lt(cases.updatedAt, staleSince()), ne(cases.status, "resolved")));
  const overdueContact = await dbClient
    .select({ total: count() })
    .from(cases)
    .where(and(visibility, isNotNull(cases.nextContactAt), lt(cases.nextContactAt, new Date()), ne(cases.status, "resolved")));
  const assignedToMe = await dbClient
    .select({ total: count() })
    .from(cases)
    .where(eq(cases.assignedTo, user.id));
  const assignedToMeUnresolved = await dbClient
    .select({ total: count() })
    .from(cases)
    .where(and(eq(cases.assignedTo, user.id), ne(cases.status, "resolved")));

  if (user.role === "team_lead") {
    const unassigned = await dbClient
      .select({ total: count() })
      .from(cases)
      .where(and(isNull(cases.assignedTo), visibility));
    const recentSafety = await dbClient
      .select({ total: count() })
      .from(safetyReports)
      .where(gt(safetyReports.createdAt, recentSince()));
    return {
      role: "team_lead" as const,
      highUrgencyCount: Number(highUrgency[0]?.total ?? 0),
      staleCaseCount: Number(stale[0]?.total ?? 0),
      unassignedCount: Number(unassigned[0]?.total ?? 0),
      recentSafetyCount: Number(recentSafety[0]?.total ?? 0),
      overdueContactCount: Number(overdueContact[0]?.total ?? 0),
      assignedToMeCount: Number(assignedToMe[0]?.total ?? 0),
      assignedToMeUnresolvedCount: Number(assignedToMeUnresolved[0]?.total ?? 0),
    };
  }

  const assigned = assignedToMe;
  const recent = await dbClient
    .select({ total: count() })
    .from(cases)
    .where(and(visibility, gt(cases.createdAt, recentSince())));
  return {
    role: "volunteer" as const,
    highUrgencyCount: Number(highUrgency[0]?.total ?? 0),
    staleCaseCount: Number(stale[0]?.total ?? 0),
    assignedToMeCount: Number(assigned[0]?.total ?? 0),
    recentCaseCount: Number(recent[0]?.total ?? 0),
    overdueContactCount: Number(overdueContact[0]?.total ?? 0),
    assignedToMeUnresolvedCount: Number(assignedToMeUnresolved[0]?.total ?? 0),
  };
}
