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
import { ApiError, apiErrorText, safetyApi, usersApi, type SafetyRecord } from "@/lib/api"
import { intlLocale, useI18n } from "@/lib/i18n"

const SAFETY_STATUSES = ["new", "acknowledged", "in_progress", "needs_follow_up", "resolved", "safe"] as const

function formatDateTime(value: string | null | undefined, locale: string) {
  if (!value) return "—"
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}

type Translate = ReturnType<typeof useI18n>["t"]

function safetyEventLabel(type: string, t: Translate): string {
  const labels: Record<string, string> = {
    safety_created: t("safety_detail.event_created"),
    status_changed: t("safety_detail.event_status"),
    assigned: t("safety_detail.event_assigned"),
    unassigned: t("safety_detail.event_unassigned"),
    follow_up_changed: t("safety_detail.event_follow_up"),
    checklist_updated: t("safety_detail.event_checklist"),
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
  const { t, locale } = useI18n()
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

  if (reportQuery.isLoading) return <LoadingState label={t("safety_detail.loading")} />

  if (reportQuery.isError) {
    const err = reportQuery.error
    const forbidden = err instanceof ApiError && (err.status === 403 || err.status === 404)
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" render={<Link href="/safety" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("safety.back_to_safety")}
        </Button>
        <ErrorState
          title={forbidden ? t("safety_detail.cannot_view") : t("safety_detail.load_error")}
          description={forbidden ? t("safety_detail.forbidden_desc") : t("safety.error_desc")}
          action={<Button variant="outline" size="sm" onClick={() => void reportQuery.refetch()}>{t("action.retry")}</Button>}
        />
      </div>
    )
  }

  if (!report) return null

  const assigneeName = report.assignedTo
    ? volunteersQuery.data?.find((v) => v.id === report.assignedTo)?.name ?? report.assignedTo.slice(0, 8)
    : t("safety_detail.unassigned")

  const saveChecklist = () => {
    updateMutation.mutate({ responseChecklist: checklist }, { onSuccess: () => setChecklistDraft(null) })
  }

  return (
    <div className="space-y-5">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" render={<Link href="/safety" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("safety.back_to_safety")}
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">{t("safety_detail.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("safety_detail.subtitle")}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">{t("safety_detail.details")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm whitespace-pre-wrap">{report.anonymizedDescription}</p>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("safety.incident_type")}>{t(`safety.type_${report.incidentType}`)}</Field>
              <Field label={t("safety_detail.urgency_field")}>{t(`urgency.${report.urgency}`)}</Field>
              <Field label={t("safety_detail.status_field")}>{t(`status.${report.status}`)}</Field>
              <Field label={t("safety_detail.needs_follow_up_field")}>{report.needsFollowUp ? t("common.yes") : t("common.no")}</Field>
              <Field label={t("safety.approximate_location")}>{report.approximateLocation || t("safety_detail.not_specified")}</Field>
              <Field label={t("safety_detail.assigned_to")}>{assigneeName}</Field>
              <Field label={t("safety_detail.occurred")}>{formatDateTime((report as { occurredAt?: string | null }).occurredAt, locale)}</Field>
              <Field label={t("safety_detail.created")}>{formatDateTime(report.createdAt, locale)}</Field>
              <Field label={t("safety_detail.updated")}>{formatDateTime(report.updatedAt, locale)}</Field>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">{t("safety_detail.lead_actions")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {!isLead ? <p className="text-sm text-muted-foreground">{t("safety_detail.lead_only_note")}</p> : null}

            {isLead ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="safety-status">{t("safety_detail.status_field")}</Label>
                  <Select
                    value={report.status}
                    disabled={updateMutation.isPending}
                    onValueChange={(value) => value && updateMutation.mutate({ status: value as SafetyRecord["status"] })}
                  >
                    <SelectTrigger id="safety-status" className="w-full">
                      <SelectValue>
                        {SAFETY_STATUSES.includes(report.status as (typeof SAFETY_STATUSES)[number])
                          ? t(`status.${report.status}`)
                          : report.status}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {SAFETY_STATUSES.map((status) => (
                        <SelectItem key={status} value={status}>{t(`status.${status}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="safety-assignee">{t("safety_detail.assignee")}</Label>
                  <Select
                    value={report.assignedTo ?? "unassigned"}
                    disabled={updateMutation.isPending}
                    onValueChange={(value) => {
                      if (!value) return
                      updateMutation.mutate({ assignedTo: value === "unassigned" ? null : value })
                    }}
                  >
                    <SelectTrigger id="safety-assignee" className="w-full">
                      <SelectValue>
                        {(report.assignedTo ?? "unassigned") === "unassigned"
                          ? t("safety_detail.unassigned")
                          : (volunteersQuery.data?.find((v) => v.id === report.assignedTo)?.name
                              ?? assigneeName
                              ?? report.assignedTo?.slice(0, 8))}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unassigned">{t("safety_detail.unassigned")}</SelectItem>
                      {volunteersQuery.data?.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {volunteersQuery.isError ? <p className="text-xs text-destructive" role="alert">{t("safety_detail.volunteers_error")}</p> : null}
                </div>

                <label htmlFor="needs-followup" className="flex items-center gap-2 text-sm">
                  <input
                    id="needs-followup"
                    type="checkbox"
                    checked={Boolean(report.needsFollowUp)}
                    disabled={updateMutation.isPending}
                    onChange={(e) => updateMutation.mutate({ needsFollowUp: e.target.checked })}
                  />
                  {t("safety_detail.needs_follow_up_field")}
                </label>

                {updateMutation.isError ? (
                  <Alert variant="destructive"><AlertDescription>{apiErrorText(updateMutation.error, t, t("safety_detail.update_error"))}</AlertDescription></Alert>
                ) : null}
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">{t("safety_detail.checklist_title")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {!isLead ? <p className="text-sm text-muted-foreground">{t("safety_detail.checklist_lead_note")}</p> : null}
          {checklist.length === 0 ? <p className="text-sm text-muted-foreground">{t("safety_detail.checklist_empty")}</p> : null}
          <ul className="space-y-2">
            {checklist.map((item, index) => (
              <li key={`${item.label}-${index}`} className="flex items-center gap-2 rounded-md border p-2">
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center gap-2 text-left text-sm"
                  disabled={!isLead}
                  aria-pressed={item.done}
                  onClick={() => {
                    const next = checklist.map((c, i) => i === index ? { ...c, done: !c.done } : c)
                    setChecklistDraft(next)
                  }}
                >
                  {item.done ? <CheckCircle className="size-4 text-primary" aria-hidden /> : <Circle className="size-4 text-muted-foreground" aria-hidden />}
                  <span className={item.done ? "text-muted-foreground line-through" : ""}>{item.label}</span>
                  <span className="sr-only">({item.done ? t("common.yes") : t("common.no")})</span>
                </button>
                {isLead ? (
                  <Button type="button" variant="ghost" size="sm" className="ml-auto min-h-11 min-w-11" aria-label={`${t("safety_detail.remove")} ${item.label}`} onClick={() => setChecklistDraft(checklist.filter((_, i) => i !== index))}>
                    <Trash data-icon="inline-start" aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>

          {isLead ? (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input value={newChecklistItem} onChange={(e) => setNewChecklistItem(e.target.value)} placeholder={t("safety_detail.new_item_placeholder")} aria-label={t("safety_detail.new_item_aria")} />
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={!newChecklistItem.trim()}
                  onClick={() => {
                    const label = newChecklistItem.trim()
                    if (!label) return
                    setChecklistDraft([...checklist, { label, done: false }])
                    setNewChecklistItem("")
                  }}
                >
                  <Plus data-icon="inline-start" aria-hidden />
                  {t("safety_detail.add")}
                </Button>
              </div>
              <div className="flex gap-2">
                <Button type="button" size="sm" className="min-h-11" disabled={updateMutation.isPending || !checklistDirty} onClick={saveChecklist}>
                  {updateMutation.isPending ? t("safety.saving") : t("safety_detail.save_checklist")}
                </Button>
                {checklistDraft !== null ? (
                  <Button type="button" size="sm" variant="ghost" className="min-h-11" disabled={updateMutation.isPending} onClick={() => setChecklistDraft(null)}>{t("safety_detail.cancel_changes")}</Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t("safety_detail.timeline")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {eventsQuery.isLoading ? <LoadingState label={t("safety_detail.timeline_loading")} /> : null}
          {eventsQuery.isError ? <ErrorState title={t("safety_detail.timeline_error")} description={t("safety_detail.timeline_error_desc")} /> : null}
          {!eventsQuery.isLoading && !eventsQuery.isError && (eventsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title={t("safety_detail.timeline_empty")} description={t("safety_detail.timeline_empty_desc")} />
          ) : null}
          <ul className="space-y-2">
            {eventsQuery.data?.map((event) => (
              <li key={event.id} className="rounded-lg border p-3">
                <p className="text-sm font-medium">{event.message || safetyEventLabel(event.type, t)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{safetyEventLabel(event.type, t)} · {event.actorName ?? t("safety_detail.system")} · {formatDateTime(event.createdAt, locale)}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
