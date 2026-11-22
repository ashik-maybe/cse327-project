import { useEffect, useState } from "react"
import Dexie, { type Table } from "dexie"
import type { CreateCaseInput } from "@campbridge/shared"
import { ApiError, casesApi } from "./api"

export type PendingCase = {
  clientId: string
  ownerId: string
  body: CreateCaseInput & { clientId: string }
  createdAt: number
}

export type CaseUpdatePatch = Partial<CreateCaseInput> & { assignedTo?: string | null }

export type PendingCaseUpdate = {
  id: string
  ownerId: string
  caseId: string
  patch: CaseUpdatePatch
  createdAt: number
}

export const PENDING_CASES_EVENT = "campbridge:pending-cases-changed"

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api"

class OfflineDb extends Dexie {
  pendingCases!: Table<PendingCase, string>
  pendingUpdates!: Table<PendingCaseUpdate, string>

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

function notifyPendingCasesChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PENDING_CASES_EVENT))
  }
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

/** Drop every queued mutation owned by this user (logout / account switch). */
export async function purgePending(ownerId: string): Promise<void> {
  if (typeof window === "undefined" || !ownerId) return
  const database = getDb()
  await database.pendingCases.where("ownerId").equals(ownerId).delete()
  await database.pendingUpdates.where("ownerId").equals(ownerId).delete()
  notifyPendingCasesChanged()
}

/** Live count of queued case creates plus queued case updates for one user. */
export function usePendingCount(ownerId?: string | null): number {
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!ownerId) return
    let cancelled = false
    const refresh = () => {
      Promise.all([listPendingCases(ownerId), listPendingUpdates(ownerId)])
        .then(([cases, updates]) => {
          if (!cancelled) setCount(cases.length + updates.length)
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
  replayInFlight = doReplayPendingCases(ownerId).finally(() => {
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
    }
  }
  const updates = await listPendingUpdates(ownerId)
  for (const item of updates) {
    try {
      await casesApi.update(item.caseId, item.patch)
      await removePendingUpdate(item.id)
      synced += 1
    } catch (error) {
      // Network failure — still offline or API unreachable. Keep the queue and
      // stop replaying; other API errors also keep the item for a later retry.
      const networkFailure =
        error instanceof ApiError &&
        (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
      if (networkFailure) break
    }
  }
  const remaining =
    (await listPendingCases(ownerId)).length + (await listPendingUpdates(ownerId)).length
  return { synced, remaining }
}
