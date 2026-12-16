import type { CreateCaseInput, CreateServicePointInput, DashboardSummary, SafetyRecord, ServicePointRecord, UpdateServicePointInput } from "@campbridge/shared"

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api"

/** Dispatched when an authenticated request is rejected with 401. */
export const SESSION_EXPIRED_EVENT = "campbridge:session-expired"

export class ApiError extends Error {
  code: string
  status: number
  field?: string
  issueCode?: string
  constructor(message: string, code: string, status: number, field?: string, issueCode?: string) {
    super(message)
    this.name = "ApiError"
    this.code = code
    this.status = status
    this.field = field
    this.issueCode = issueCode
  }
}

export function apiErrorText(error: unknown, t: (key: string) => string, fallback?: string): string {
  if (error instanceof ApiError) {
    if (error.issueCode) {
      const k = `validation.${error.issueCode}`
      const v = t(k)
      if (typeof v === "string" && v !== k) return v
    }
    if (error.code) {
      const k = `errors.${error.code}`
      const v = t(k)
      if (typeof v === "string" && v !== k) return v
    }
    return error.message || fallback || "Request failed"
  }
  if (error instanceof Error && error.message) return error.message
  return fallback || "Request failed"
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE"
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, timeoutMs, signal } = options
  const controller = new AbortController()
  const timeout = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined

  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener("abort", () => controller.abort(), { once: true })
  }

  let res: Response
  try {
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body && !isFormData ? { "Content-Type": "application/json" } : undefined,
      body: body ? (isFormData ? (body as FormData) : JSON.stringify(body)) : undefined,
      credentials: "include",
      signal: controller.signal,
    })
  } catch {
    if (controller.signal.aborted) {
      throw new ApiError("Request timed out", "TIMEOUT", 408)
    }
    throw new ApiError("Network unavailable", "NETWORK_ERROR", 0)
  } finally {
    if (timeout) clearTimeout(timeout)
  }

  if (res.status === 204) return undefined as T

  const data = await res.json().catch(() => null)

  if (!res.ok) {
    const message = data?.error?.message ?? "Request failed"
    const code = data?.error?.code ?? "UNKNOWN"
    const field = typeof data?.error?.field === "string" ? data.error.field : undefined
    const issueCode = typeof data?.error?.issueCode === "string" ? data.error.issueCode : undefined
    // Auth endpoints handle 401 themselves (inline form errors, logged-out /me).
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    }
    throw new ApiError(message, code, res.status, field, issueCode)
  }

  return data as T
}

export const get = <T>(path: string, options?: Omit<RequestOptions, "method" | "body">) =>
  api<T>(path, { ...options, method: "GET" })

export const post = <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "method" | "body">) =>
  api<T>(path, { ...options, method: "POST", body })

export const patch = <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "method" | "body">) =>
  api<T>(path, { ...options, method: "PATCH", body })

export const del = <T>(path: string, options?: Omit<RequestOptions, "method" | "body">) =>
  api<T>(path, { ...options, method: "DELETE" })

// ---- Domain helpers ----

export type Paginated<T> = { items: T[]; total: number; page: number; limit: number }

export type MeResponse = {
  user: { id: string; name: string; email: string; role: "volunteer" | "team_lead"; mustResetPassword?: boolean } | null
}

export type OAuthProvider = "google" | "facebook" | "github"

export function oauthStartUrl(provider: OAuthProvider, returnTo = "/dashboard"): string {
  const params = new URLSearchParams({ returnTo })
  return `${API_BASE}/auth/oauth/${provider}/start?${params.toString()}`
}

export function oauthErrorKey(
  code: string,
):
  | "auth.oauth_cancelled"
  | "auth.oauth_state_invalid"
  | "auth.oauth_email_missing"
  | "auth.oauth_facebook_email_conflict"
  | "auth.oauth_github_email_conflict"
  | "auth.oauth_unverified_email"
  | "auth.oauth_not_configured"
  | "auth.oauth_temporarily_unavailable"
  | "auth.oauth_account_disabled"
  | "auth.oauth_link_conflict"
  | "auth.oauth_failed" {
  switch (code) {
    case "oauth_cancelled":
      return "auth.oauth_cancelled"
    case "oauth_state_invalid":
      return "auth.oauth_state_invalid"
    case "oauth_email_missing":
      return "auth.oauth_email_missing"
    case "oauth_facebook_email_conflict":
      return "auth.oauth_facebook_email_conflict"
    case "oauth_github_email_conflict":
      return "auth.oauth_github_email_conflict"
    case "oauth_unverified_email":
      return "auth.oauth_unverified_email"
    case "oauth_not_configured":
      return "auth.oauth_not_configured"
    case "oauth_temporarily_unavailable":
      return "auth.oauth_temporarily_unavailable"
    case "oauth_account_disabled":
      return "auth.oauth_account_disabled"
    case "oauth_link_conflict":
      return "auth.oauth_link_conflict"
    case "oauth_failed":
      return "auth.oauth_failed"
    default:
      return "auth.oauth_failed"
  }
}

export const authApi = {
  login: (email: string, password: string) =>
    post<MeResponse>("/auth/login", { email, password }),
  register: (input: { name: string; email: string; password: string; role?: string }) =>
    post<MeResponse>("/auth/register", input),
  logout: () => post<{ ok: boolean }>("/auth/logout"),
  me: () => get<MeResponse>("/auth/me"),
  resetPassword: (password: string, currentPassword?: string) =>
    post<{ ok: boolean }>("/auth/reset-password", {
      password,
      ...(currentPassword ? { currentPassword } : {}),
    }),
}

export type CaseRecord = {
  id: string
  summary: string
  description?: string | null
  category: string
  urgency: string
  status: string
  locationName?: string | null
  latitude?: number | null
  longitude?: number | null
  nextContact?: string | null
  nextContactAt?: string | null
  lastContactedAt?: string | null
  contactChannel?: "phone" | "whatsapp" | "other" | "none" | null
  contactValue?: string | null
  contactConsent?: boolean | null
  source?: string
  aiAssisted?: boolean
  aiSource?: string | null
  createdBy?: string | null
  assignedTo?: string | null
  assigneeName?: string | null
  createdAt?: string
  updatedAt?: string
}

export type CaseEvent = {
  id: string
  caseId: string
  actorUserId?: string | null
  actorName?: string | null
  type: string
  message?: string | null
  details?: unknown
  createdAt: string
}

export type CaseAttachment = {
  id: string
  caseId: string
  uploadedBy?: string | null
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt?: string | null
}

export const casesApi = {
  list: (params?: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v !== undefined && v !== "") qs.set(k, String(v))
    }
    const suffix = qs.toString() ? `?${qs}` : ""
    return get<Paginated<CaseRecord>>(`/cases${suffix}`)
  },
  get: (id: string) => get<CaseRecord>(`/cases/${id}`),
  create: (input: CreateCaseInput) => post<{ case: CaseRecord; created: boolean }>("/cases", input),
  update: (id: string, input: Omit<Partial<CreateCaseInput>, "nextContactAt"> & { assignedTo?: string | null; nextContactAt?: string | null }) =>
    patch<CaseRecord>(`/cases/${id}`, input),
  notes: (id: string) => get<Array<{ note: string; createdAt: string; userName?: string }>>(`/cases/${id}/notes`),
  addNote: (id: string, note: string) => post(`/cases/${id}/notes`, { note }),
  markContacted: (id: string) => post<CaseRecord>(`/cases/${id}/mark-contacted`),
  timeline: (id: string) => get<CaseEvent[]>(`/cases/${id}/timeline`),
  possibleDuplicates: (params: { summary?: string; contactValue?: string; latitude?: number; longitude?: number }) => {
    const qs = new URLSearchParams()
    if (params.summary) qs.set("summary", params.summary)
    if (params.contactValue) qs.set("contactValue", params.contactValue)
    if (typeof params.latitude === "number") qs.set("latitude", String(params.latitude))
    if (typeof params.longitude === "number") qs.set("longitude", String(params.longitude))
    const suffix = qs.toString() ? `?${qs}` : ""
    return get<{ items: Array<Pick<CaseRecord, "id" | "summary" | "category" | "urgency" | "status" | "locationName" | "latitude" | "longitude" | "contactValue" | "nextContact" | "createdAt">> }>(`/cases/possible-duplicates${suffix}`)
  },
  attachments: (caseId: string) => get<CaseAttachment[]>(`/cases/${caseId}/attachments`),
  uploadAttachments: (caseId: string, files: File[]) => {
    const form = new FormData()
    for (const file of files) form.append("files", file, file.name)
    return post<{ items: CaseAttachment[] }>(`/cases/${caseId}/attachments`, form)
  },
  attachmentUrl: (caseId: string, attachmentId: string) => `${API_BASE}/cases/${caseId}/attachments/${attachmentId}`,
  downloadAttachment: async (caseId: string, attachmentId: string) => {
    const res = await fetch(`${API_BASE}/cases/${caseId}/attachments/${attachmentId}`, { credentials: "include" })
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      throw new ApiError(data?.error?.message ?? "Could not download attachment", data?.error?.code ?? "UNKNOWN", res.status)
    }
    return res.blob()
  },
  deleteAttachment: (caseId: string, attachmentId: string) => del<{ ok: boolean; id: string }>(`/cases/${caseId}/attachments/${attachmentId}`),
  exportUrl: (params?: Record<string, string | number | boolean | undefined>, mode: "redacted" | "full" = "redacted") => {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v !== undefined && v !== "") qs.set(k, String(v))
    }
    qs.set("mode", mode)
    const suffix = qs.toString() ? `?${qs}` : ""
    return `${API_BASE}/cases/export${suffix}`
  },
}

// ---- AI helpers ----

export type CaseIntakeResponse = {
  englishSummary: string
  category: string
  urgency: string
  nextContact: string
  originalText: string
  provider: string
}

export type TriageResponse = {
  category: string
  urgency: string
  nextContact: string
  provider: string
}

export type AnonymizeResponse = {
  anonymizedText: string
  redactionCount: number
  provider: string
}

export type FollowUpResponse = {
  suggestion: string
  provider: string
}

export type CaseIntakeInput = {
  banglaText?: string
  sampleId?: string
  audioBase64?: string
  audioMimeType?: string
}

export type TriageInput = { text: string }

export type AnonymizeInput = { text: string; useAi?: boolean }

export const aiApi = {
  caseIntake: (
    body: CaseIntakeInput,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => post<CaseIntakeResponse>("/ai/case-intake", body, options),
  triage: (body: TriageInput) => post<TriageResponse>("/ai/triage", body),
  // Accept a legacy bare string too so in-flight callers keep compiling; prefer AnonymizeInput.
  anonymize: (body: AnonymizeInput | string, options?: { timeoutMs?: number; signal?: AbortSignal }) =>
    post<AnonymizeResponse>("/ai/anonymize", typeof body === "string" ? { text: body } : body, { timeoutMs: 60000, ...options }),
  followUp: (body: { summary?: string; category?: string }, options?: { timeoutMs?: number; signal?: AbortSignal }) =>
    post<FollowUpResponse>("/ai/follow-up", body, { timeoutMs: 60000, ...options }),
}

export const dashboardApi = {
  summary: () => get<DashboardSummary>("/dashboard/summary"),
}

export const healthApi = {
  get: () => get<{ status: string }>("/health"),
  ready: () =>
    get<{
      status: string
      db: "up" | "down"
      ai: "configured" | "fallback"
      aiMode?: "auto" | "remote" | "fallback"
      aiMissing?: string[]
    }>("/ready"),
}

export const safetyApi = {
  list: (params?: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v !== undefined && v !== "") qs.set(k, String(v))
    }
    const suffix = qs.toString() ? `?${qs}` : ""
    return get<Paginated<SafetyRecord>>(`/safety${suffix}`)
  },
  get: (id: string) => get<SafetyRecord>(`/safety/${id}`),
  create: (input: {
    incidentType: SafetyRecord["incidentType"]
    anonymizedDescription: string
    originalDescription?: string
    storeOriginal?: boolean
    approximateLocation?: string
    occurredAt?: string
    urgency: SafetyRecord["urgency"]
  }) => post<SafetyRecord>("/safety", input),
  update: (id: string, input: { status?: SafetyRecord["status"]; assignedTo?: string | null; needsFollowUp?: boolean; responseChecklist?: Array<{ label: string; done: boolean }> }) =>
    patch<SafetyRecord>(`/safety/${id}`, input),
  updateStatus: (id: string, status: SafetyRecord["status"]) => patch<SafetyRecord>(`/safety/${id}`, { status }),
  events: (id: string) => get<Array<{ id: string; type: string; message?: string | null; createdAt: string; actorName?: string | null }>>(`/safety/${id}/events`),
}

export const servicePointsApi = {
  list: (params?: { category?: string; includeInactive?: boolean }) => {
    const qs = new URLSearchParams()
    if (params?.category) qs.set("category", params.category)
    if (params?.includeInactive) qs.set("includeInactive", "true")
    const suffix = qs.toString() ? `?${qs}` : ""
    return get<ServicePointRecord[]>(`/service-points${suffix}`)
  },
  create: (input: CreateServicePointInput) => post<ServicePointRecord[]>("/service-points", input),
  update: (id: string, input: UpdateServicePointInput) => patch<ServicePointRecord[]>(`/service-points/${id}`, input),
  remove: (id: string) => del<ServicePointRecord[]>(`/service-points/${id}`),
}

export type ManagedUser = {
  id: string
  name: string
  email: string
  role: "volunteer" | "team_lead"
  isDisabled: boolean
  mustResetPassword: boolean
  sessionVersion: number
  createdAt?: string
}

export const usersApi = {
  volunteers: () => get<Array<{ id: string; name: string }>>("/users/volunteers"),
  list: () => get<ManagedUser[]>("/users"),
  updateRole: (id: string, role: "volunteer" | "team_lead") => patch<ManagedUser>(`/users/${id}/role`, { role }),
  setDisabled: (id: string, disabled: boolean) => patch<ManagedUser>(`/users/${id}/disabled`, { disabled }),
  resetPassword: (id: string, password: string) =>
    post<{ ok: boolean; user: ManagedUser }>(`/users/${id}/reset-password`, { password }),
  revokeSessions: (id: string) => post<{ ok: boolean; self: boolean; sessionVersion: number }>(`/users/${id}/revoke-sessions`),
  revokeAllSessions: () => post<{ ok: boolean; count: number; selfIncluded: boolean }>("/users/revoke-all-sessions"),
}

export type AuditLogRecord = {
  id: string
  actorUserId?: string | null
  actorName?: string | null
  actorEmail?: string | null
  action: string
  targetType: string
  targetId?: string | null
  details?: unknown
  createdAt: string
}

export const auditLogsApi = {
  list: (limit = 50) => get<AuditLogRecord[]>(`/audit-logs?limit=${encodeURIComponent(String(limit))}`),
}

export type { DashboardSummary, SafetyRecord, ServicePointRecord } from "@campbridge/shared"
