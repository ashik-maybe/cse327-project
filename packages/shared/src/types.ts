import * as schemas from "./schemas/auth";
import * as caseSchemas from "./schemas/case";
import * as safetySchemas from "./schemas/safety";
import * as servicePointSchemas from "./schemas/service-point";
export type RegisterInput = import("zod").infer<typeof schemas.registerSchema>;
export type CreateCaseInput = import("zod").infer<typeof caseSchemas.createCaseSchema>;
export type UpdateCaseInput = import("zod").infer<typeof caseSchemas.updateCaseSchema>;
export type CreateSafetyInput = import("zod").infer<typeof safetySchemas.createSafetySchema>;
export type UpdateSafetyInput = import("zod").infer<typeof safetySchemas.updateSafetySchema>;
export type CreateServicePointInput = import("zod").infer<typeof servicePointSchemas.createServicePointSchema>;
export type UpdateServicePointInput = import("zod").infer<typeof servicePointSchemas.updateServicePointSchema>;

export type SafetyRecord = {
  id: string;
  incidentType: "threat" | "harassment" | "other";
  anonymizedDescription: string;
  originalDescription?: string | null;
  storeOriginal?: boolean;
  approximateLocation?: string | null;
  urgency: "low" | "medium" | "high" | "critical";
  status: "new" | "acknowledged" | "in_progress" | "needs_follow_up" | "resolved" | "safe";
  assignedTo?: string | null;
  needsFollowUp?: boolean | null;
  responseChecklist?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  createdBy?: string | null;
};

export type DashboardSummary =
  | {
      role: "volunteer";
      highUrgencyCount: number;
      staleCaseCount: number;
      assignedToMeCount: number;
      recentCaseCount: number;
      overdueContactCount: number;
      assignedToMeUnresolvedCount: number;
    }
  | {
      role: "team_lead";
      highUrgencyCount: number;
      staleCaseCount: number;
      unassignedCount: number;
      recentSafetyCount: number;
      overdueContactCount: number;
      assignedToMeCount: number;
      assignedToMeUnresolvedCount: number;
    };

export type CaseEventRecord = {
  id: string;
  caseId: string;
  actorUserId?: string | null;
  actorName?: string | null;
  type: string;
  message?: string | null;
  details?: unknown;
  createdAt: string;
};

export type ServicePointRecord = {
  id: string;
  name: string;
  category: string;
  area?: string | null;
  description?: string | null;
  contactNote?: string | null;
  latitude: number;
  longitude: number;
  openingHours?: string | null;
  isActive: boolean;
  createdAt: string;
};
