"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, CheckCircle, Circle, Plus, Trash } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import { useAuth } from "@/lib/auth"
import { ApiError, safetyApi, usersApi, type SafetyRecord } from "@/lib/api"

const SAFETY_STATUSES = ["new", "acknowledged", "in_progress", "needs_follow_up", "resolved", "safe"] as const

function formatDateTime(value?: string | null) {
  if (!value) return "—"
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}

function safetyEventLabel(type: string): string {
  const labels: Record<string, string> = {
    safety_created: "Report created",
    status_changed: "Status changed",
    assigned: "Assigned",
    unassigned: "Unassigned",
    follow_up_changed: "Follow-up changed",
    checklist_updated: "Checklist updated",
  }
  return labels[type] ?? type.replaceAll("_", " ")
}

type ChecklistItem = { label: string; done: boolean }

function parseChecklist(value: unknown): ChecklistItem[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (!item || typeof item !== "object") return null
        const label = "label" in item && typeof item.label === "string" ? item.label : ""
        const done = "done" in item ? Boolean((item as { done?: unknown }).done) : false
        return label ? { label, done } : null
      })
      .filter((item): item is ChecklistItem => Boolean(item))
  }
  if (typeof value === "string") {
    try {
      return parseChecklist(JSON.parse(value))
    } catch {
      return []
    }
  }
  return []
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}

export default function SafetyDetailPage() {
  const params = useParams<{ id: string }>()
  const id = params.id
  const { user } = useAuth()
  const isLead = user?.role === "team_lead"
  const queryClient = useQueryClient()
  const [checklistDraft, setChecklistDraft] = useState<ChecklistItem[] | null>(null)
  const [newChecklistItem, setNewChecklistItem] = useState("")

  const reportQuery = useQuery({
    queryKey: ["safety", id],
    queryFn: () => safetyApi.get(id),
  })

  const eventsQuery = useQuery({
    queryKey: ["safety", id, "events"],
    queryFn: () => safetyApi.events(id),
  })

  const volunteersQuery = useQuery({
    queryKey: ["users", "volunteers"],
    queryFn: usersApi.volunteers,
    enabled: isLead,
  })

  const updateMutation = useMutation({
    mutationFn: (input: { status?: SafetyRecord["status"]; assignedTo?: string | null; needsFollowUp?: boolean; responseChecklist?: ChecklistItem[] }) =>
      safetyApi.update(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["safety", id] })
      void queryClient.invalidateQueries({ queryKey: ["safety", id, "events"] })
      void queryClient.invalidateQueries({ queryKey: ["safety", "reports"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
  })

  const report = reportQuery.data
  const checklist = checklistDraft ?? parseChecklist(report?.responseChecklist)
  const checklistDirty = useMemo(() => {
    if (checklistDraft === null) return false
    return JSON.stringify(checklistDraft) !== JSON.stringify(parseChecklist(report?.responseChecklist))
  }, [checklistDraft, report?.responseChecklist])

  if (reportQuery.isLoading) return <LoadingState label="Loading safety report…" />

  if (reportQuery.isError) {
    const err = reportQuery.error
    const forbidden = err instanceof ApiError && (err.status === 403 || err.status === 404)
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" render={<Link href="/safety" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          Back to safety
        </Button>
        <ErrorState
          title={forbidden ? "You cannot view this report" : "Could not load this report"}
          description={forbidden ? "It may belong to another user or not exist." : "Check your connection and try again."}
          action={<Button variant="outline" size="sm" onClick={() => void reportQuery.refetch()}>Retry</Button>}
        />
      </div>
    )
  }

  if (!report) return null

  const assigneeName = report.assignedTo
    ? volunteersQuery.data?.find((v) => v.id === report.assignedTo)?.name ?? report.assignedTo.slice(0, 8)
    : "Unassigned"

  const saveChecklist = () => {
    updateMutation.mutate({ responseChecklist: checklist }, { onSuccess: () => setChecklistDraft(null) })
  }

  return (
    <div className="space-y-5">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" render={<Link href="/safety" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          Back to safety
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">Safety report</h1>
        <p className="text-sm text-muted-foreground">Anonymized report details and response workflow. Original identifying details are not shown.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm whitespace-pre-wrap">{report.anonymizedDescription}</p>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Incident type"><span className="capitalize">{report.incidentType}</span></Field>
              <Field label="Urgency"><span className="capitalize">{report.urgency}</span></Field>
              <Field label="Status"><span className="capitalize">{report.status.replaceAll("_", " ")}</span></Field>
              <Field label="Needs follow-up">{report.needsFollowUp ? "Yes" : "No"}</Field>
              <Field label="Approximate location">{report.approximateLocation || "Not specified"}</Field>
              <Field label="Assigned to">{assigneeName}</Field>
              <Field label="Occurred">{formatDateTime((report as { occurredAt?: string | null }).occurredAt)}</Field>
              <Field label="Created">{formatDateTime(report.createdAt)}</Field>
              <Field label="Updated">{formatDateTime(report.updatedAt)}</Field>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Lead actions</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {!isLead ? <p className="text-sm text-muted-foreground">Only team leads can update safety workflow fields.</p> : null}

            {isLead ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="safety-status">Status</Label>
                  <Select
                    value={report.status}
                    disabled={updateMutation.isPending}
                    onValueChange={(value) => value && updateMutation.mutate({ status: value as SafetyRecord["status"] })}
                  >
                    <SelectTrigger id="safety-status" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SAFETY_STATUSES.map((status) => (
                        <SelectItem key={status} value={status}>{status.replaceAll("_", " ")}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="safety-assignee">Assignee</Label>
                  <Select
                    value={report.assignedTo ?? "unassigned"}
                    disabled={updateMutation.isPending}
                    onValueChange={(value) => {
                      if (!value) return
                      updateMutation.mutate({ assignedTo: value === "unassigned" ? null : value })
                    }}
                  >
                    <SelectTrigger id="safety-assignee" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unassigned">Unassigned</SelectItem>
                      {volunteersQuery.data?.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {volunteersQuery.isError ? <p className="text-xs text-destructive" role="alert">Could not load volunteers.</p> : null}
                </div>

                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(report.needsFollowUp)}
                    disabled={updateMutation.isPending}
                    onChange={(e) => updateMutation.mutate({ needsFollowUp: e.target.checked })}
                  />
                  Needs follow-up
                </label>

                {updateMutation.isError ? (
                  <Alert variant="destructive"><AlertDescription>{updateMutation.error instanceof Error ? updateMutation.error.message : "Could not update report."}</AlertDescription></Alert>
                ) : null}
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Response checklist</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {!isLead ? <p className="text-sm text-muted-foreground">Checklist is visible to authorized users; only team leads can edit it.</p> : null}
          {checklist.length === 0 ? <p className="text-sm text-muted-foreground">No checklist items yet.</p> : null}
          <ul className="space-y-2">
            {checklist.map((item, index) => (
              <li key={`${item.label}-${index}`} className="flex items-center gap-2 rounded-md border p-2">
                <button
                  type="button"
                  className="inline-flex items-center gap-2 text-left text-sm"
                  disabled={!isLead}
                  onClick={() => {
                    const next = checklist.map((c, i) => i === index ? { ...c, done: !c.done } : c)
                    setChecklistDraft(next)
                  }}
                >
                  {item.done ? <CheckCircle className="size-4 text-primary" aria-hidden /> : <Circle className="size-4 text-muted-foreground" aria-hidden />}
                  <span className={item.done ? "text-muted-foreground line-through" : ""}>{item.label}</span>
                </button>
                {isLead ? (
                  <Button type="button" variant="ghost" size="sm" className="ml-auto" aria-label={`Remove ${item.label}`} onClick={() => setChecklistDraft(checklist.filter((_, i) => i !== index))}>
                    <Trash data-icon="inline-start" aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>

          {isLead ? (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input value={newChecklistItem} onChange={(e) => setNewChecklistItem(e.target.value)} placeholder="Add checklist item" aria-label="New checklist item" />
                <Button
                  type="button"
                  variant="outline"
                  disabled={!newChecklistItem.trim()}
                  onClick={() => {
                    const label = newChecklistItem.trim()
                    if (!label) return
                    setChecklistDraft([...checklist, { label, done: false }])
                    setNewChecklistItem("")
                  }}
                >
                  <Plus data-icon="inline-start" aria-hidden />
                  Add
                </Button>
              </div>
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={updateMutation.isPending || !checklistDirty} onClick={saveChecklist}>
                  {updateMutation.isPending ? "Saving…" : "Save checklist"}
                </Button>
                {checklistDraft !== null ? (
                  <Button type="button" size="sm" variant="ghost" disabled={updateMutation.isPending} onClick={() => setChecklistDraft(null)}>Cancel changes</Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Timeline</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {eventsQuery.isLoading ? <LoadingState label="Loading timeline…" /> : null}
          {eventsQuery.isError ? <ErrorState title="Could not load timeline" description="Try again in a moment." /> : null}
          {!eventsQuery.isLoading && !eventsQuery.isError && (eventsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No timeline yet" description="Safety report activity will appear here." />
          ) : null}
          <ul className="space-y-2">
            {eventsQuery.data?.map((event) => (
              <li key={event.id} className="rounded-lg border p-3">
                <p className="text-sm font-medium">{event.message || safetyEventLabel(event.type)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{safetyEventLabel(event.type)} · {event.actorName ?? "System"} · {formatDateTime(event.createdAt)}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
