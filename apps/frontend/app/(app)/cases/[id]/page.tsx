"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, DownloadSimple, MapPin, Paperclip, PaperPlaneTilt, ChatCircleText, Sparkle, Trash, User, Clock } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import { CategoryLabel, StatusBadge, UrgencyBadge } from "@/components/case-badges"
import { useAuth } from "@/lib/auth"
import { ApiError, apiErrorText, aiApi, casesApi, usersApi, type CaseAttachment, type CaseEvent } from "@/lib/api"
import { enqueueCaseUpdate, enqueueMarkContacted, type CaseUpdatePatch } from "@/lib/offline"
import { intlLocale, useI18n } from "@/lib/i18n"

type Translate = ReturnType<typeof useI18n>["t"]

function formatDateTime(value: string | null | undefined, locale: string) {
  if (!value) return "—"
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}

function toDateTimeLocalValue(value?: string | null) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromDateTimeLocalValue(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function formatBytes(bytes: number, locale: string): string {
  const fmt = (value: number, maximumFractionDigits: number) =>
    new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits }).format(value)
  if (bytes < 1024) return `${fmt(bytes, 0)} B`
  if (bytes < 1024 * 1024) return `${fmt(bytes / 1024, 1)} KB`
  return `${fmt(bytes / (1024 * 1024), 2)} MB`
}

function caseEventLabel(event: CaseEvent, t: Translate): string {
  const labels: Record<string, string> = {
    case_created: t("cases_detail.event_case_created"),
    status_changed: t("safety_detail.event_status"),
    case_assigned: t("cases_detail.event_case_assigned"),
    case_unassigned: t("safety_detail.event_unassigned"),
    contact_updated: t("cases_detail.event_contact_updated"),
    note_added: t("cases_detail.event_note_added"),
    contact_marked: t("cases_detail.event_contact_marked"),
    case_updated: t("cases_detail.event_case_updated"),
  }
  return labels[event.type] ?? event.type.replaceAll("_", " ")
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}

export default function CaseDetailPage() {
  const params = useParams<{ id: string }>()
  const id = params.id
  const { user } = useAuth()
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const [note, setNote] = useState("")
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [deleteAttachmentTarget, setDeleteAttachmentTarget] = useState<CaseAttachment | null>(null)
  const [nextContactDraft, setNextContactDraft] = useState<string | null>(null)
  const [nowTs, setNowTs] = useState(() => Date.now())
  const attachmentInputRef = useRef<HTMLInputElement | null>(null)
  const [backHref, setBackHref] = useState("/cases")

  // Return to the originating cases-list URL (filters/page preserved by
  // the list page in sessionStorage) when available.
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = window.sessionStorage.getItem("campbridge.cases.returnTo")
        if (saved && /^\/cases($|\?)/.test(saved)) setBackHref(saved)
      } catch {
        // ignore storage failures
      }
    })
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNowTs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const isLead = user?.role === "team_lead"

  const caseQuery = useQuery({
    queryKey: ["cases", id],
    queryFn: () => casesApi.get(id),
  })

  const notesQuery = useQuery({
    queryKey: ["cases", id, "notes"],
    queryFn: () => casesApi.notes(id),
  })

  const timelineQuery = useQuery({
    queryKey: ["cases", id, "timeline"],
    queryFn: () => casesApi.timeline(id),
  })

  const attachmentsQuery = useQuery({
    queryKey: ["cases", id, "attachments"],
    queryFn: () => casesApi.attachments(id),
  })

  const volunteersQuery = useQuery({
    queryKey: ["users", "volunteers"],
    queryFn: usersApi.volunteers,
    enabled: isLead,
  })

  const assignMutation = useMutation({
    mutationFn: async (assignedTo: string | null) => {
      const patch: CaseUpdatePatch = { assignedTo }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueCaseUpdate(id, patch, user?.id ?? "")
        return { queued: true as const, patch }
      }
      try {
        const result = await casesApi.update(id, patch)
        return { queued: false as const, result }
      } catch (error) {
        const networkFailure =
          error instanceof ApiError &&
          (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
        if (networkFailure) {
          await enqueueCaseUpdate(id, patch, user?.id ?? "")
          return { queued: true as const, patch }
        }
        throw error
      }
    },
    onSuccess: (data, assignedTo) => {
      if (data.queued) {
        const assigneeName =
          assignedTo === null
            ? null
            : volunteersQuery.data?.find((volunteer) => volunteer.id === assignedTo)?.name ?? null
        queryClient.setQueryData(["cases", id], (current: unknown) => {
          if (!current || typeof current !== "object") return current
          return { ...current, assignedTo, assigneeName }
        })
        void queryClient.invalidateQueries({ queryKey: ["cases"] })
        void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
        void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["cases", id] })
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
      void queryClient.invalidateQueries({ queryKey: ["cases"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
  })

  const statusMutation = useMutation({
    mutationFn: async (status: "new" | "in_progress" | "referred" | "resolved") => {
      const patch: CaseUpdatePatch = { status }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueCaseUpdate(id, patch, user?.id ?? "")
        return { queued: true as const, patch }
      }
      try {
        const result = await casesApi.update(id, patch)
        return { queued: false as const, result }
      } catch (error) {
        const networkFailure =
          error instanceof ApiError &&
          (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
        if (networkFailure) {
          await enqueueCaseUpdate(id, patch, user?.id ?? "")
          return { queued: true as const, patch }
        }
        throw error
      }
    },
    onSuccess: (data, status) => {
      if (data.queued) {
        queryClient.setQueryData(["cases", id], (current: unknown) => {
          if (!current || typeof current !== "object") return current
          return { ...current, status }
        })
        void queryClient.invalidateQueries({ queryKey: ["cases"] })
        void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
        void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["cases", id] })
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
      void queryClient.invalidateQueries({ queryKey: ["cases"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
  })

  const addNote = useMutation({
    mutationFn: (text: string) => casesApi.addNote(id, text),
    onSuccess: () => {
      setNote("")
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "notes"] })
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
    },
  })

  const followUpMutation = useMutation({
    mutationFn: (input: { summary: string; category: string }) => aiApi.followUp(input),
  })

  const markContactedMutation = useMutation({
    mutationFn: async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueMarkContacted(id, user?.id ?? "")
        return { queued: true as const }
      }
      try {
        const result = await casesApi.markContacted(id)
        return { queued: false as const, result }
      } catch (error) {
        const networkFailure =
          error instanceof ApiError &&
          (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
        if (networkFailure) {
          await enqueueMarkContacted(id, user?.id ?? "")
          return { queued: true as const }
        }
        throw error
      }
    },
    onSuccess: (data) => {
      setNextContactDraft(null)
      if (data.queued) {
        const nowIso = new Date().toISOString()
        queryClient.setQueryData(["cases", id], (current: unknown) => {
          if (!current || typeof current !== "object") return current
          return { ...current, lastContactedAt: nowIso, nextContactAt: null }
        })
        void queryClient.invalidateQueries({ queryKey: ["cases"] })
        void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
        void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["cases", id] })
      void queryClient.invalidateQueries({ queryKey: ["cases"] })
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
  })

  const nextContactMutation = useMutation({
    mutationFn: async (nextContactAt: string | null) => {
      const patch: CaseUpdatePatch = { nextContactAt }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueCaseUpdate(id, patch, user?.id ?? "")
        return { queued: true as const, patch }
      }
      try {
        const result = await casesApi.update(id, patch)
        return { queued: false as const, result }
      } catch (error) {
        const networkFailure =
          error instanceof ApiError &&
          (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
        if (networkFailure) {
          await enqueueCaseUpdate(id, patch, user?.id ?? "")
          return { queued: true as const, patch }
        }
        throw error
      }
    },
    onSuccess: (data, nextContactAt) => {
      setNextContactDraft(null)
      if (data.queued) {
        queryClient.setQueryData(["cases", id], (current: unknown) => {
          if (!current || typeof current !== "object") return current
          return { ...current, nextContactAt }
        })
        void queryClient.invalidateQueries({ queryKey: ["cases"] })
        void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
        void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["cases", id] })
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "timeline"] })
      void queryClient.invalidateQueries({ queryKey: ["cases"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
  })

  const uploadAttachmentsMutation = useMutation({
    mutationFn: (files: File[]) => casesApi.uploadAttachments(id, files),
    onSuccess: () => {
      setAttachmentError(null)
      if (attachmentInputRef.current) attachmentInputRef.current.value = ""
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "attachments"] })
    },
    onError: (error) => {
      setAttachmentError(apiErrorText(error, t, t("cases_detail.upload_error_generic")))
    },
  })

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) => casesApi.deleteAttachment(id, attachmentId),
    onSuccess: () => {
      setAttachmentError(null)
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "attachments"] })
    },
    onError: (error) => {
      setAttachmentError(apiErrorText(error, t, t("cases_detail.delete_error_generic")))
    },
  })

  if (caseQuery.isLoading) {
    return <LoadingState label={t("cases_detail.loading_case")} />
  }

  if (caseQuery.isError) {
    const forbidden = caseQuery.error instanceof ApiError && (caseQuery.error.status === 403 || caseQuery.error.status === 404)
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" render={<Link href={backHref} />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("cases_new.back_to_cases")}
        </Button>
        <ErrorState
          title={forbidden ? t("cases_detail.cannot_view") : t("cases_detail.load_error")}
          description={forbidden ? t("cases_detail.forbidden_desc") : t("cases.error_desc")}
          action={
            <Button variant="outline" size="sm" onClick={() => void caseQuery.refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      </div>
    )
  }

  const item = caseQuery.data
  if (!item) return null

  const nextContactValue = nextContactDraft ?? toDateTimeLocalValue(item.nextContactAt)
  const nextContactDirty = nextContactDraft !== null && nextContactDraft !== toDateTimeLocalValue(item.nextContactAt)
  const overdue = item.nextContactAt ? new Date(item.nextContactAt).getTime() < nowTs && item.status !== "resolved" : false

  return (
    <div className="space-y-5">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" render={<Link href={backHref} />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("cases_new.back_to_cases")}
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <UrgencyBadge urgency={item.urgency} />
              <StatusBadge status={item.status} />
              <CategoryLabel category={item.category} />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">{item.summary}</h1>
          </div>
          {isLead ? (
            <div className="w-full sm:w-44">
              <label htmlFor="status" className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("cases_detail.update_status")}
              </label>
              <Select
                value={item.status}
                disabled={statusMutation.isPending}
                onValueChange={(value) => {
                  if (value) statusMutation.mutate(value as "new" | "in_progress" | "referred" | "resolved")
                }}
              >
                <SelectTrigger id="status" className="w-full">
                  <SelectValue>
                    {["new", "in_progress", "referred", "resolved"].includes(item.status)
                      ? t(`status.${item.status}`)
                      : item.status}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">{t("status.new")}</SelectItem>
                  <SelectItem value="in_progress">{t("status.in_progress")}</SelectItem>
                  <SelectItem value="referred">{t("status.referred")}</SelectItem>
                  <SelectItem value="resolved">{t("status.resolved")}</SelectItem>
                </SelectContent>
              </Select>
              {statusMutation.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  {apiErrorText(statusMutation.error, t, t("cases_detail.status_update_error"))}
                </p>
              ) : null}
              {statusMutation.data?.queued === true ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">
                  {t("cases_new.queued_default")}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">{t("safety_detail.details")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm whitespace-pre-wrap">{item.description || t("cases_detail.no_description")}</p>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("cases_new.location_label")}>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4 text-muted-foreground" aria-hidden />
                  {item.locationName || t("safety_detail.not_specified")}
                </span>
              </Field>
              <Field label={t("cases_new.next_contact_label")}>{item.nextContact || t("safety_detail.not_specified")}</Field>
              <Field label={t("cases_new.next_contact_due")}>
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{item.nextContactAt ? formatDateTime(item.nextContactAt, locale) : t("cases_detail.not_set")}</span>
                  {overdue ? <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">{t("cases_detail.overdue")}</span> : null}
                </span>
              </Field>
              <Field label={t("cases_detail.last_contacted")}>{item.lastContactedAt ? formatDateTime(item.lastContactedAt, locale) : t("cases_detail.not_set")}</Field>
              <Field label={t("cases_detail.contact_channel")}>{item.contactChannel && item.contactChannel !== "none" ? t(`cases_new.contact_${item.contactChannel}`) : t("safety_detail.not_specified")}</Field>
              <Field label={t("cases_detail.contact_value")}>{item.contactConsent && item.contactValue ? item.contactValue : item.contactValue ? t("cases_detail.hidden_no_consent") : t("safety_detail.not_specified")}</Field>
              <Field label={t("cases_detail.source")}>{item.source === "voice" ? t("cases_detail.voice_intake") : t("cases_detail.manual_entry")}</Field>
              <Field label={t("cases_detail.ai_assisted")}>{item.aiAssisted ? `${t("common.yes")} (${item.aiSource ?? "AI"})` : t("common.no")}</Field>
              <Field label={t("safety_detail.created")}>{formatDateTime(item.createdAt, locale)}</Field>
              <Field label={t("safety_detail.updated")}>{formatDateTime(item.updatedAt, locale)}</Field>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("cases_detail.at_a_glance")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
              <User className="size-4 text-muted-foreground" aria-hidden />
              <span>{t("cases_detail.assigned_label")}: {item.assigneeName ?? (item.assignedTo ? item.assignedTo.slice(0, 8) : t("safety_detail.unassigned"))}</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Clock className="size-4 text-muted-foreground" aria-hidden />
              <span>{t("cases_detail.opened")} {formatDateTime(item.createdAt, locale)}</span>
            </div>
            {isLead ? (
              <div className="space-y-1 border-t pt-3">
                <label htmlFor="assignee" className="block text-xs font-medium text-muted-foreground">
                  {t("cases_detail.assign_volunteer")}
                </label>
                <Select
                  value={item.assignedTo ?? "unassigned"}
                  onValueChange={(value) => {
                    if (!value) return
                    assignMutation.mutate(value === "unassigned" ? null : value)
                  }}
                  disabled={assignMutation.isPending}
                >
                  <SelectTrigger id="assignee" className="w-full">
                    <SelectValue>
                      {(() => {
                        const value = item.assignedTo ?? "unassigned"
                        if (value === "unassigned") return t("safety_detail.unassigned")
                        return volunteersQuery.data?.find((volunteer) => volunteer.id === value)?.name
                          ?? item.assigneeName
                          ?? value.slice(0, 8)
                      })()}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">{t("safety_detail.unassigned")}</SelectItem>
                    {volunteersQuery.data?.map((volunteer) => (
                      <SelectItem key={volunteer.id} value={volunteer.id}>
                        {volunteer.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {volunteersQuery.isError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {t("safety_detail.volunteers_error")}
                  </p>
                ) : null}
                {assignMutation.isError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {apiErrorText(assignMutation.error, t, t("cases_detail.assign_error"))}
                  </p>
                ) : null}
                {assignMutation.data?.queued === true ? (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">
                    {t("cases_new.queued_default")}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-2 border-t pt-3">
              <Label htmlFor="nextContactAt">{t("cases_new.next_contact_due")}</Label>
              <Input
                id="nextContactAt"
                type="datetime-local"
                value={nextContactValue}
                onChange={(event) => setNextContactDraft(event.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  disabled={nextContactMutation.isPending || !nextContactDirty}
                  onClick={() => nextContactMutation.mutate(fromDateTimeLocalValue(nextContactValue))}
                >
                  {nextContactMutation.isPending ? t("cases_new.saving") : t("cases_detail.save_due_date")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-11"
                  disabled={nextContactMutation.isPending || (!item.nextContactAt && !nextContactValue)}
                  onClick={() => {
                    setNextContactDraft("")
                    nextContactMutation.mutate(null)
                  }}
                >
                  {t("cases_detail.clear")}
                </Button>
              </div>
              {nextContactMutation.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  {apiErrorText(nextContactMutation.error, t, t("cases_detail.next_contact_error"))}
                </p>
              ) : null}
              {nextContactMutation.data?.queued === true ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">{t("cases_new.queued_default")}</p>
              ) : null}
              {overdue ? <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{t("cases_detail.overdue_note")}</p> : null}
            </div>

            <div className="space-y-2">
              <Label>{t("cases_detail.contact_follow_up")}</Label>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={markContactedMutation.isPending}
                onClick={() => markContactedMutation.mutate()}
              >
                {markContactedMutation.isPending ? t("cases_new.saving") : t("cases_detail.mark_contacted")}
              </Button>
              {markContactedMutation.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  {apiErrorText(markContactedMutation.error, t, t("cases_detail.mark_error"))}
                </p>
              ) : null}
              {markContactedMutation.data?.queued === true ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">{t("cases_new.queued_default")}</p>
              ) : null}
            </div>

            {item.latitude != null && item.longitude != null ? (
              <p className="text-xs text-muted-foreground">
                {t("cases_detail.coordinates_label")} {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Paperclip className="size-4 text-muted-foreground" aria-hidden />
            {t("cases_detail.attachments_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={attachmentInputRef}
              type="file"
              multiple
              className="sr-only"
              aria-label={t("cases_detail.upload_aria")}
              onChange={(event) => {
                const files = event.target.files ? Array.from(event.target.files) : []
                if (files.length === 0) return
                setAttachmentError(null)
                uploadAttachmentsMutation.mutate(files)
              }}
              disabled={uploadAttachmentsMutation.isPending}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={() => attachmentInputRef.current?.click()}
              disabled={uploadAttachmentsMutation.isPending}
            >
              <Paperclip data-icon="inline-start" aria-hidden />
              {uploadAttachmentsMutation.isPending ? t("cases_detail.uploading") : t("cases_detail.upload_files")}
            </Button>
            <p className="text-xs text-muted-foreground">{t("cases_detail.upload_hint")}</p>
          </div>

          {attachmentError ? (
            <Alert variant="destructive"><AlertDescription>{attachmentError}</AlertDescription></Alert>
          ) : null}

          {attachmentsQuery.isLoading ? <LoadingState label={t("cases_detail.attachments_loading")} /> : null}
          {attachmentsQuery.isError ? (
            <ErrorState
              title={t("cases_detail.attachments_error")}
              description={apiErrorText(attachmentsQuery.error, t, t("safety_detail.timeline_error_desc"))}
            />
          ) : null}

          {!attachmentsQuery.isLoading && !attachmentsQuery.isError && (attachmentsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title={t("cases_detail.attachments_empty")} description={t("cases_detail.attachments_empty_desc")} />
          ) : null}

          <ul className="space-y-2">
            {attachmentsQuery.data?.map((attachment: CaseAttachment) => (
              <li key={attachment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={attachment.originalName}>{attachment.originalName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(attachment.sizeBytes, locale)} · {formatDateTime(attachment.createdAt, locale)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    render={<a href={casesApi.attachmentUrl(id, attachment.id)} target="_blank" rel="noreferrer" />}
                  >
                    <DownloadSimple data-icon="inline-start" aria-hidden />
                    {t("cases_detail.download")}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="min-h-11 min-w-11"
                    aria-label={`${t("cases_detail.delete")} ${attachment.originalName}`}
                    disabled={deleteAttachmentMutation.isPending}
                    onClick={() => setDeleteAttachmentTarget(attachment)}
                  >
                    <Trash data-icon="inline-start" aria-hidden />
                    {t("cases_detail.delete")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ChatCircleText className="size-4 text-muted-foreground" aria-hidden />
            {t("cases_detail.notes_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{t("cases_detail.ai_follow_up_title")}</p>
                <p className="text-xs text-muted-foreground">{t("cases_detail.ai_follow_up_desc")}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                disabled={followUpMutation.isPending}
                onClick={() => followUpMutation.mutate({ summary: item.summary, category: item.category })}
              >
                <Sparkle data-icon="inline-start" aria-hidden />
                {followUpMutation.isPending ? t("cases_detail.suggesting") : t("cases_detail.suggest_follow_up")}
              </Button>
            </div>

            {followUpMutation.isError ? (
              <p className="text-xs text-destructive" role="alert">
                {apiErrorText(followUpMutation.error, t, t("cases_detail.suggestion_error"))}
              </p>
            ) : null}

            {followUpMutation.data ? (
              <div className="space-y-2 rounded-md border bg-background p-3">
                <p className="text-sm whitespace-pre-wrap">{followUpMutation.data.suggestion}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">{t("cases_new.provider")}: {followUpMutation.data.provider}</p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-11"
                    onClick={() => {
                      const suggestion = followUpMutation.data?.suggestion
                      if (!suggestion) return
                      setNote((current) => (current.trim() ? `${current.trim()}\n\n${suggestion}` : suggestion))
                    }}
                  >
                    {t("cases_detail.insert_into_note")}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault()
              const text = note.trim()
              if (text) addNote.mutate(text)
            }}
          >
            <Textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("cases_detail.note_placeholder")}
              aria-label={t("cases_detail.note_aria")}
              rows={3}
            />
            {addNote.isError ? (
              <p className="text-xs text-destructive" role="alert">
                {apiErrorText(addNote.error, t, t("cases_detail.note_error"))}
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" size="sm" className="min-h-11" disabled={!note.trim() || addNote.isPending}>
                <PaperPlaneTilt data-icon="inline-start" aria-hidden />
                {addNote.isPending ? t("cases_detail.adding") : t("cases_detail.add_note")}
              </Button>
            </div>
          </form>

          {notesQuery.isLoading ? <LoadingState label={t("cases_detail.notes_loading")} /> : null}

          {notesQuery.isError ? (
            <ErrorState title={t("cases_detail.notes_error")} description={t("safety_detail.timeline_error_desc")} />
          ) : null}

          {!notesQuery.isLoading && !notesQuery.isError && (notesQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title={t("cases_detail.notes_empty")} description={t("cases_detail.notes_empty_desc")} />
          ) : null}

          <ul className="space-y-3">
            {notesQuery.data?.map((entry, index) => (
              <li key={`${entry.createdAt}-${index}`} className="rounded-lg border p-3">
                <p className="text-sm whitespace-pre-wrap">{entry.note}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {entry.userName ?? t("cases_detail.teammate")} · {formatDateTime(entry.createdAt, locale)}
                </p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("safety_detail.timeline")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {timelineQuery.isLoading ? <LoadingState label={t("safety_detail.timeline_loading")} /> : null}
          {timelineQuery.isError ? <ErrorState title={t("safety_detail.timeline_error")} description={t("safety_detail.timeline_error_desc")} /> : null}
          {!timelineQuery.isLoading && !timelineQuery.isError && (timelineQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title={t("safety_detail.timeline_empty")} description={t("cases_detail.timeline_empty_desc")} />
          ) : null}
          <ul className="space-y-2">
            {timelineQuery.data?.map((event) => (
              <li key={event.id} className="rounded-lg border p-3">
                <p className="text-sm font-medium">{event.message || caseEventLabel(event, t)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {caseEventLabel(event, t)} · {event.actorName ?? t("safety_detail.system")} · {formatDateTime(event.createdAt, locale)}
                </p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Dialog open={!!deleteAttachmentTarget} onOpenChange={(open) => { if (!open) setDeleteAttachmentTarget(null) }}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("cases_detail.delete_attachment_title")}</DialogTitle>
            <DialogDescription>
              {deleteAttachmentTarget
                ? t("cases_detail.delete_attachment_desc").replace("{name}", deleteAttachmentTarget.originalName)
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteAttachmentTarget(null)}>
              {t("action.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteAttachmentMutation.isPending}
              onClick={() => {
                if (deleteAttachmentTarget) {
                  deleteAttachmentMutation.mutate(deleteAttachmentTarget.id)
                  setDeleteAttachmentTarget(null)
                }
              }}
            >
              {t("cases_detail.delete_attachment_action")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
