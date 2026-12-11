import { pgTable, uuid, text, timestamp, boolean, doublePrecision, integer, uniqueIndex, index } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  role: text("role", { enum: ["volunteer", "team_lead"] }).notNull(),
  sessionVersion: integer("session_version").notNull().default(0),
  isDisabled: boolean("is_disabled").notNull().default(false),
  mustResetPassword: boolean("must_reset_password").notNull().default(false),
  passwordResetAt: timestamp("password_reset_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const cases = pgTable("cases", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: text("client_id"),
  createdBy: uuid("created_by").references(() => users.id),
  assignedTo: uuid("assigned_to").references(() => users.id),
  summary: text("summary").notNull(),
  description: text("description"),
  category: text("category", { enum: ["shelter", "protection", "food", "wash", "health", "other"] }).notNull(),
  urgency: text("urgency", { enum: ["low", "medium", "high", "critical"] }).notNull(),
  status: text("status", { enum: ["new", "in_progress", "referred", "resolved"] }).default("new"),
  locationName: text("location_name"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  nextContact: text("next_contact"),
  nextContactAt: timestamp("next_contact_at", { withTimezone: true }),
  lastContactedAt: timestamp("last_contacted_at", { withTimezone: true }),
  contactChannel: text("contact_channel", { enum: ["phone", "whatsapp", "other", "none"] }),
  contactValue: text("contact_value"),
  contactConsent: boolean("contact_consent").default(false),
  source: text("source", { enum: ["manual", "voice"] }).default("manual"),
  aiAssisted: boolean("ai_assisted").default(false),
  aiSource: text("ai_source"),
  clientCreatedAt: timestamp("client_created_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  uniqClient: uniqueIndex("cases_created_by_client_id").on(t.createdBy, t.clientId),
  statusIdx: index("cases_status_idx").on(t.status),
  urgencyIdx: index("cases_urgency_idx").on(t.urgency),
  assignedToIdx: index("cases_assigned_to_idx").on(t.assignedTo),
  createdByIdx: index("cases_created_by_idx").on(t.createdBy),
  updatedAtIdx: index("cases_updated_at_idx").on(t.updatedAt),
  nextContactAtIdx: index("cases_next_contact_at_idx").on(t.nextContactAt),
}));

export const caseNotes = pgTable("case_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").references(() => cases.id),
  userId: uuid("user_id").references(() => users.id),
  note: text("note").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({ caseIdIdx: index("case_notes_case_id_idx").on(t.caseId) }));

export const caseEvents = pgTable("case_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").references(() => cases.id, { onDelete: "cascade" }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  type: text("type").notNull(),
  message: text("message"),
  details: text("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({ caseIdCreatedAtIdx: index("case_events_case_id_created_at_idx").on(t.caseId, t.createdAt) }));

export const caseAttachments = pgTable("case_attachments", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").references(() => cases.id, { onDelete: "cascade" }).notNull(),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  storagePath: text("storage_path").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({ caseIdIdx: index("case_attachments_case_id_idx").on(t.caseId) }));

export const safetyReports = pgTable("safety_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: text("client_id"),
  createdBy: uuid("created_by").references(() => users.id),
  assignedTo: uuid("assigned_to").references(() => users.id),
  incidentType: text("incident_type", { enum: ["threat", "harassment", "other"] }).notNull(),
  anonymizedDescription: text("anonymized_description").notNull(),
  originalDescription: text("original_description"),
  storeOriginal: boolean("store_original").default(false),
  approximateLocation: text("approximate_location"),
  urgency: text("urgency", { enum: ["low", "medium", "high", "critical"] }).notNull(),
  status: text("status", { enum: ["new", "acknowledged", "in_progress", "needs_follow_up", "resolved", "safe"] }).default("new"),
  needsFollowUp: boolean("needs_follow_up").default(false),
  responseChecklist: text("response_checklist"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  uniqSafetyClient: uniqueIndex("safety_created_by_client_id").on(t.createdBy, t.clientId),
  statusIdx: index("safety_reports_status_idx").on(t.status),
  createdByIdx: index("safety_reports_created_by_idx").on(t.createdBy),
  assignedToIdx: index("safety_reports_assigned_to_idx").on(t.assignedTo),
}));

export const safetyEvents = pgTable("safety_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  safetyReportId: uuid("safety_report_id").references(() => safetyReports.id, { onDelete: "cascade" }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  type: text("type").notNull(),
  message: text("message"),
  details: text("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({ reportIdCreatedAtIdx: index("safety_events_report_id_created_at_idx").on(t.safetyReportId, t.createdAt) }));

export const servicePoints = pgTable("service_points", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  area: text("area"),
  description: text("description"),
  contactNote: text("contact_note"),
  latitude: doublePrecision("latitude").notNull(),
  longitude: doublePrecision("longitude").notNull(),
  openingHours: text("opening_hours"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  uniqName: uniqueIndex("service_points_name_unique").on(t.name),
  activeCategoryIdx: index("service_points_active_category_idx").on(t.isActive, t.category),
}));

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id"),
  details: text("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  createdAtIdx: index("audit_logs_created_at_idx").on(t.createdAt),
  actorUserIdIdx: index("audit_logs_actor_user_id_idx").on(t.actorUserId),
  actionIdx: index("audit_logs_action_idx").on(t.action),
}));

export const oauthAccounts = pgTable("oauth_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  provider: text("provider", { enum: ["google", "facebook", "github"] }).notNull(),
  providerAccountId: text("provider_account_id").notNull(),
  providerEmail: text("provider_email"),
  providerEmailVerified: boolean("provider_email_verified"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  uniqProviderAccount: uniqueIndex("oauth_accounts_provider_account_unique").on(t.provider, t.providerAccountId),
  uniqUserProvider: uniqueIndex("oauth_accounts_user_provider_unique").on(t.userId, t.provider),
  userIdIdx: index("oauth_accounts_user_id_idx").on(t.userId),
}));
