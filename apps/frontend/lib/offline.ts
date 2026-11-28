import { useEffect, useState } from "react"
import Dexie, { type Table } from "dexie"
import type { CreateCaseInput } from "@campbridge/shared"
import { ApiError, SESSION_EXPIRED_EVENT, casesApi } from "./api"

export type PendingCase = {
  clientId: string
  ownerId: string
  body: CreateCaseInput & { clientId: string }
  createdAt: number
}

export type CaseUpdatePatch = Omit<Partial<CreateCaseInput>, "nextContactAt"> & {
  assignedTo?: string | null
  nextContactAt?: string | null
}

export type PendingCaseUpdate = {
  id: string
  ownerId: string
  caseId: string
  patch: CaseUpdatePatch
  createdAt: number
}

export type PendingCaseAction = {
  id: string
  ownerId: string
  caseId: string
  action: "mark_contacted"
  createdAt: number
}

export type FailedSyncPayload =
  | { kind: "create"; body: CreateCaseInput & { clientId: string }; clientId: string }
  | { kind: "update"; caseId: string; patch: CaseUpdatePatch }
  | { kind: "mark_contacted"; caseId: string };

export type FailedSync = {
  id: string
  ownerId: string
  label: string
  error: string
  payload: FailedSyncPayload
  createdAt: number
}

export const PENDING_CASES_EVENT = "campbridge:pending-cases-changed"
export const SYNC_FAILED_EVENT = "campbridge:sync-failed"

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api"

class OfflineDb extends Dexie {
  pendingCases!: Table<PendingCase, string>
  pendingUpdates!: Table<PendingCaseUpdate, string>
  pendingCaseActions!: Table<PendingCaseAction, string>
  failedSync!: Table<FailedSync, string>

  constructor() {
    super("campbridge")
    this.version(1).stores({ pendingCases: "clientId, createdAt" })
    this.version(2).stores({
      pendingCases: "clientId, createdAt",
      pendingUpdates: "id, caseId, createdAt",
    })
    // v3 scopes every queue row to the user who created it. Rows written by
    // older builds cannot be attributed safely, so they are dropped.
    this.version(3)
      .stores({
        pendingCases: "clientId, ownerId, [ownerId+createdAt]",
        pendingUpdates: "id, ownerId, [ownerId+createdAt]",
      })
      .upgrade(async (tx) => {
        await tx.table("pendingCases").clear()
        await tx.table("pendingUpdates").clear()
      })
    this.version(4).stores({
      pendingCases: "clientId, ownerId, [ownerId+createdAt]",
      pendingUpdates: "id, ownerId, [ownerId+createdAt]",
      failedSync: "id, ownerId, createdAt",
    })
    this.version(5).stores({
      pendingCases: "clientId, ownerId, [ownerId+createdAt]",
      pendingUpdates: "id, ownerId, [ownerId+createdAt]",
      pendingCaseActions: "id, ownerId, caseId, [ownerId+createdAt]",
      failedSync: "id, ownerId, createdAt",
    })
  }
}

let db: OfflineDb | null = null

function getDb(): OfflineDb {
  if (typeof window === "undefined") {
    throw new Error("Offline storage is only available in the browser")
  }
  if (!db) db = new OfflineDb()
  return db
}

const pendingChannel =
  typeof window !== "undefined" && "BroadcastChannel" in window
    ? new BroadcastChannel("campbridge-pending")
    : null

function notifyPendingCasesChanged() {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(PENDING_CASES_EVENT))
  pendingChannel?.postMessage("pending")
}

function notifySyncFailed() {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(SYNC_FAILED_EVENT))
  pendingChannel?.postMessage("failed")
}

async function recordSyncFailure(
  ownerId: string,
  label: string,
  error: string,
  payload: FailedSyncPayload
): Promise<void> {
  await getDb().failedSync.put({ id: newId(), ownerId, label, error, payload, createdAt: Date.now() })
  notifySyncFailed()
}

export async function listFailedSync(ownerId: string): Promise<FailedSync[]> {
  if (typeof window === "undefined" || !ownerId) return []
  return getDb().failedSync.where("ownerId").equals(ownerId).sortBy("createdAt")
}

export async function dismissFailedSync(id: string): Promise<void> {
  await getDb().failedSync.delete(id)
  notifySyncFailed()
}

/** Re-queue a failed mutation so a user can retry after fixing the cause. */
export async function retryFailedSync(id: string): Promise<void> {
  const failed = await getDb().failedSync.get(id)
  if (!failed) return
  const payload = failed.payload
  if (payload.kind === "create") {
    await enqueueCase(payload.body, failed.ownerId)
  } else if (payload.kind === "update") {
    await enqueueCaseUpdate(payload.caseId, payload.patch, failed.ownerId)
  } else {
    await enqueueMarkContacted(payload.caseId, failed.ownerId)
  }
  await getDb().failedSync.delete(id)
  notifyPendingCasesChanged()
  notifySyncFailed()
}

export function useSyncFailures(ownerId?: string | null): FailedSync[] {
  const [items, setItems] = useState<FailedSync[]>([])

  useEffect(() => {
    if (!ownerId) return
    let cancelled = false
    const refresh = () => {
      listFailedSync(ownerId)
        .then((rows) => {
          if (!cancelled) setItems(rows)
        })
        .catch(() => {
          if (!cancelled) setItems([])
        })
    }
    refresh()
    window.addEventListener(SYNC_FAILED_EVENT, refresh)
    return () => {
      cancelled = true
      window.removeEventListener(SYNC_FAILED_EVENT, refresh)
    }
  }, [ownerId])

  return ownerId ? items : []
}

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export async function enqueueCase(
  body: CreateCaseInput & { clientId: string },
  ownerId: string
): Promise<void> {
  if (!ownerId) throw new Error("OFFLINE_OWNER_REQUIRED")
  await getDb().pendingCases.put({ clientId: body.clientId, ownerId, body, createdAt: Date.now() })
  notifyPendingCasesChanged()
}

export async function listPendingCases(ownerId: string): Promise<PendingCase[]> {
  if (typeof window === "undefined" || !ownerId) return []
  return getDb().pendingCases.where("ownerId").equals(ownerId).sortBy("createdAt")
}

export async function removePendingCase(clientId: string): Promise<void> {
  await getDb().pendingCases.delete(clientId)
  notifyPendingCasesChanged()
}

export async function enqueueCaseUpdate(
  caseId: string,
  patch: CaseUpdatePatch,
  ownerId: string
): Promise<void> {
  if (!ownerId) throw new Error("OFFLINE_OWNER_REQUIRED")
  const record: PendingCaseUpdate = {
    id: newId(),
    ownerId,
    caseId,
    patch,
    createdAt: Date.now(),
  }
  await getDb().pendingUpdates.put(record)
  notifyPendingCasesChanged()
}

export async function listPendingUpdates(ownerId: string): Promise<PendingCaseUpdate[]> {
  if (typeof window === "undefined" || !ownerId) return []
  return getDb().pendingUpdates.where("ownerId").equals(ownerId).sortBy("createdAt")
}

export async function removePendingUpdate(id: string): Promise<void> {
  await getDb().pendingUpdates.delete(id)
  notifyPendingCasesChanged()
}

export async function enqueueMarkContacted(caseId: string, ownerId: string): Promise<void> {
  if (!ownerId) throw new Error("OFFLINE_OWNER_REQUIRED")
  const record: PendingCaseAction = {
    id: newId(),
    ownerId,
    caseId,
    action: "mark_contacted",
    createdAt: Date.now(),
  }
  await getDb().pendingCaseActions.put(record)
  notifyPendingCasesChanged()
}

export async function listPendingCaseActions(ownerId: string): Promise<PendingCaseAction[]> {
  if (typeof window === "undefined" || !ownerId) return []
  return getDb().pendingCaseActions.where("ownerId").equals(ownerId).sortBy("createdAt")
}

export async function removePendingCaseAction(id: string): Promise<void> {
  await getDb().pendingCaseActions.delete(id)
  notifyPendingCasesChanged()
}

/** Drop every queued mutation owned by this user (logout / account switch). */
export async function purgePending(ownerId: string): Promise<void> {
  if (typeof window === "undefined" || !ownerId) return
  const database = getDb()
  await database.pendingCases.where("ownerId").equals(ownerId).delete()
  await database.pendingUpdates.where("ownerId").equals(ownerId).delete()
  await database.pendingCaseActions.where("ownerId").equals(ownerId).delete()
  notifyPendingCasesChanged()
}

/** Live count of queued case creates plus queued case updates for one user. */
export function usePendingCount(ownerId?: string | null): number {
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!ownerId) return
    let cancelled = false
    const refresh = () => {
      Promise.all([listPendingCases(ownerId), listPendingUpdates(ownerId), listPendingCaseActions(ownerId)])
        .then(([cases, updates, actions]) => {
          if (!cancelled) setCount(cases.length + updates.length + actions.length)
        })
        .catch(() => {
          if (!cancelled) setCount(0)
        })
    }
    refresh()
    window.addEventListener(PENDING_CASES_EVENT, refresh)
    window.addEventListener("online", refresh)
    return () => {
      cancelled = true
      window.removeEventListener(PENDING_CASES_EVENT, refresh)
      window.removeEventListener("online", refresh)
    }
  }, [ownerId])

  return ownerId ? count : 0
}

let replayInFlight: Promise<{ synced: number; remaining: number }> | null = null

export function replayPendingCases(ownerId: string): Promise<{ synced: number; remaining: number }> {
  if (!ownerId) return Promise.resolve({ synced: 0, remaining: 0 })
  if (replayInFlight) return replayInFlight
  const run = () => doReplayPendingCases(ownerId)
  const locked =
    typeof navigator !== "undefined" && "locks" in navigator
      ? (navigator.locks.request(`campbridge-replay-${ownerId}`, run) as unknown as Promise<{
          synced: number
          remaining: number
        }>)
      : run()
  replayInFlight = locked.finally(() => {
    replayInFlight = null
  })
  return replayInFlight
}

async function doReplayPendingCases(ownerId: string): Promise<{ synced: number; remaining: number }> {
  const pending = await listPendingCases(ownerId)
  let synced = 0
  for (const item of pending) {
    let res: Response
    try {
      res = await fetch(`${API_BASE}/cases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item.body),
        credentials: "include",
      })
    } catch {
      // Network failure — still offline or API unreachable. Keep the queue.
      break
    }
    // Backend dedupes on (created_by, client_id); a `created: false` response
    // means the case was already stored, so it is safe to drop from the queue.
    // Any other non-2xx keeps the item so it can be retried later.
    if (res.ok) {
      await removePendingCase(item.clientId)
      synced += 1
      continue
    }
    if (res.status === 401) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
      break
    }
    if (res.status === 429 || res.status >= 500) break
    await recordSyncFailure(ownerId, item.body.summary?.slice(0, 80) || "Queued case", `HTTP ${res.status}`, {
      kind: "create",
      body: item.body,
      clientId: item.clientId,
    })
    await removePendingCase(item.clientId)
  }
  const updates = await listPendingUpdates(ownerId)
  for (const item of updates) {
    try {
      await casesApi.update(item.caseId, item.patch)
      await removePendingUpdate(item.id)
      synced += 1
    } catch (error) {
      const networkFailure =
        error instanceof ApiError &&
        (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
      if (networkFailure) break
      const label = `Update for case ${item.caseId.slice(0, 8)}`
      if (error instanceof ApiError) {
        if (error.status === 401) {
          window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
          break
        }
        if (error.status === 429 || error.status >= 500) break
        await recordSyncFailure(ownerId, label, error.message, {
          kind: "update",
          caseId: item.caseId,
          patch: item.patch,
        })
        await removePendingUpdate(item.id)
        continue
      }
      await recordSyncFailure(ownerId, label, "Unknown sync error", {
        kind: "update",
        caseId: item.caseId,
        patch: item.patch,
      })
      await removePendingUpdate(item.id)
    }
  }
  const actions = await listPendingCaseActions(ownerId)
  for (const item of actions) {
    try {
      await casesApi.markContacted(item.caseId)
      await removePendingCaseAction(item.id)
      synced += 1
    } catch (error) {
      const networkFailure =
        error instanceof ApiError &&
        (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
      if (networkFailure) break
      const label = `Mark contacted for case ${item.caseId.slice(0, 8)}`
      if (error instanceof ApiError) {
        if (error.status === 401) {
          window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
          break
        }
        if (error.status === 429 || error.status >= 500) break
        await recordSyncFailure(ownerId, label, error.message, { kind: "mark_contacted", caseId: item.caseId })
        await removePendingCaseAction(item.id)
        continue
      }
      await recordSyncFailure(ownerId, label, "Unknown sync error", { kind: "mark_contacted", caseId: item.caseId })
      await removePendingCaseAction(item.id)
    }
  }
  const remaining =
    (await listPendingCases(ownerId)).length +
    (await listPendingUpdates(ownerId)).length +
    (await listPendingCaseActions(ownerId)).length
  return { synced, remaining }
}
