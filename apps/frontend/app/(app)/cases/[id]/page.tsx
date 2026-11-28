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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import { CategoryLabel, StatusBadge, UrgencyBadge } from "@/components/case-badges"
import { useAuth } from "@/lib/auth"
import { ApiError, aiApi, casesApi, usersApi, type CaseAttachment, type CaseEvent } from "@/lib/api"
import { enqueueCaseUpdate, enqueueMarkContacted, type CaseUpdatePatch } from "@/lib/offline"

function formatDateTime(value?: string | null) {
  if (!value) return "—"
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function caseEventLabel(event: CaseEvent): string {
  const labels: Record<string, string> = {
    case_created: "Case created",
    status_changed: "Status changed",
    case_assigned: "Case assigned",
    case_unassigned: "Case unassigned",
    contact_updated: "Contact updated",
    note_added: "Note added",
    contact_marked: "Marked contacted",
    case_updated: "Case updated",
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
  const queryClient = useQueryClient()
  const [note, setNote] = useState("")
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [nextContactDraft, setNextContactDraft] = useState<string | null>(null)
  const [nowTs, setNowTs] = useState(() => Date.now())
  const attachmentInputRef = useRef<HTMLInputElement | null>(null)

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
      setAttachmentError(error instanceof ApiError ? error.message : "Could not upload attachment(s).")
    },
  })

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) => casesApi.deleteAttachment(id, attachmentId),
    onSuccess: () => {
      setAttachmentError(null)
      void queryClient.invalidateQueries({ queryKey: ["cases", id, "attachments"] })
    },
    onError: (error) => {
      setAttachmentError(error instanceof ApiError ? error.message : "Could not delete attachment.")
    },
  })

  if (caseQuery.isLoading) {
    return <LoadingState label="Loading case…" />
  }

  if (caseQuery.isError) {
    const forbidden = caseQuery.error instanceof ApiError && (caseQuery.error.status === 403 || caseQuery.error.status === 404)
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" render={<Link href="/cases" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          Back to cases
        </Button>
        <ErrorState
          title={forbidden ? "You cannot view this case" : "Could not load this case"}
          description={forbidden ? "It may belong to another volunteer." : "Check your connection and try again."}
          action={
            <Button variant="outline" size="sm" onClick={() => void caseQuery.refetch()}>
              Retry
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
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" render={<Link href="/cases" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          Back to cases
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
                Update status
              </label>
              <Select
                value={item.status}
                disabled={statusMutation.isPending}
                onValueChange={(value) => {
                  if (value) statusMutation.mutate(value as "new" | "in_progress" | "referred" | "resolved")
                }}
              >
                <SelectTrigger id="status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New</SelectItem>
                  <SelectItem value="in_progress">In progress</SelectItem>
                  <SelectItem value="referred">Referred</SelectItem>
                  <SelectItem value="resolved">Resolved</SelectItem>
                </SelectContent>
              </Select>
              {statusMutation.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  {statusMutation.error instanceof Error ? statusMutation.error.message : "Could not update status."}
                </p>
              ) : null}
              {statusMutation.data?.queued === true ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">
                  Queued — will sync when online
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm whitespace-pre-wrap">{item.description || "No description provided."}</p>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Location">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4 text-muted-foreground" aria-hidden />
                  {item.locationName || "Not specified"}
                </span>
              </Field>
              <Field label="Next contact">{item.nextContact || "Not specified"}</Field>
              <Field label="Next contact due">
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{item.nextContactAt ? formatDateTime(item.nextContactAt) : "Not set"}</span>
                  {overdue ? <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">Overdue</span> : null}
                </span>
              </Field>
              <Field label="Last contacted">{item.lastContactedAt ? formatDateTime(item.lastContactedAt) : "Not recorded"}</Field>
              <Field label="Contact channel">{item.contactChannel && item.contactChannel !== "none" ? item.contactChannel : "Not specified"}</Field>
              <Field label="Contact value">{item.contactConsent && item.contactValue ? item.contactValue : item.contactValue ? "Hidden (no consent)" : "Not specified"}</Field>
              <Field label="Source">{item.source === "voice" ? "Voice intake" : "Manual entry"}</Field>
              <Field label="AI assisted">{item.aiAssisted ? `Yes (${item.aiSource ?? "AI"})` : "No"}</Field>
              <Field label="Created">{formatDateTime(item.createdAt)}</Field>
              <Field label="Updated">{formatDateTime(item.updatedAt)}</Field>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">At a glance</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
              <User className="size-4 text-muted-foreground" aria-hidden />
              <span>Assigned: {item.assigneeName ?? (item.assignedTo ? item.assignedTo.slice(0, 8) : "Unassigned")}</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Clock className="size-4 text-muted-foreground" aria-hidden />
              <span>Opened {formatDateTime(item.createdAt)}</span>
            </div>
            {isLead ? (
              <div className="space-y-1 border-t pt-3">
                <label htmlFor="assignee" className="block text-xs font-medium text-muted-foreground">
                  Assign volunteer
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
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                    {volunteersQuery.data?.map((volunteer) => (
                      <SelectItem key={volunteer.id} value={volunteer.id}>
                        {volunteer.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {volunteersQuery.isError ? (
                  <p className="text-xs text-destructive" role="alert">
                    Could not load volunteers.
                  </p>
                ) : null}
                {assignMutation.isError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {assignMutation.error instanceof Error ? assignMutation.error.message : "Could not assign case."}
                  </p>
                ) : null}
                {assignMutation.data?.queued === true ? (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">
                    Queued — will sync when online
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-2 border-t pt-3">
              <Label htmlFor="nextContactAt">Next contact due</Label>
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
                  disabled={nextContactMutation.isPending || !nextContactDirty}
                  onClick={() => nextContactMutation.mutate(fromDateTimeLocalValue(nextContactValue))}
                >
                  {nextContactMutation.isPending ? "Saving…" : "Save due date"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={nextContactMutation.isPending || (!item.nextContactAt && !nextContactValue)}
                  onClick={() => {
                    setNextContactDraft("")
                    nextContactMutation.mutate(null)
                  }}
                >
                  Clear
                </Button>
              </div>
              {nextContactMutation.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  {nextContactMutation.error instanceof Error ? nextContactMutation.error.message : "Could not update next contact due."}
                </p>
              ) : null}
              {nextContactMutation.data?.queued === true ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">Queued — will sync when online</p>
              ) : null}
              {overdue ? <p className="text-xs font-medium text-amber-700 dark:text-amber-300">This contact is overdue.</p> : null}
            </div>

            <div className="space-y-2">
              <Label>Contact follow-up</Label>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={markContactedMutation.isPending}
                onClick={() => markContactedMutation.mutate()}
              >
                {markContactedMutation.isPending ? "Saving…" : "Mark contacted"}
              </Button>
              {markContactedMutation.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  {markContactedMutation.error instanceof Error ? markContactedMutation.error.message : "Could not mark as contacted."}
                </p>
              ) : null}
              {markContactedMutation.data?.queued === true ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">Queued — will sync when online</p>
              ) : null}
            </div>

            {item.latitude != null && item.longitude != null ? (
              <p className="text-xs text-muted-foreground">
                Coordinates {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Paperclip className="size-4 text-muted-foreground" aria-hidden />
            Attachments
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={attachmentInputRef}
              type="file"
              multiple
              className="sr-only"
              aria-label="Upload case attachments"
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
              onClick={() => attachmentInputRef.current?.click()}
              disabled={uploadAttachmentsMutation.isPending}
            >
              <Paperclip data-icon="inline-start" aria-hidden />
              {uploadAttachmentsMutation.isPending ? "Uploading…" : "Upload files"}
            </Button>
            <p className="text-xs text-muted-foreground">Photos/docs only. Max 5 MB per file.</p>
          </div>

          {attachmentError ? (
            <Alert variant="destructive"><AlertDescription>{attachmentError}</AlertDescription></Alert>
          ) : null}

          {attachmentsQuery.isLoading ? <LoadingState label="Loading attachments…" /> : null}
          {attachmentsQuery.isError ? (
            <ErrorState
              title="Could not load attachments"
              description={attachmentsQuery.error instanceof ApiError ? attachmentsQuery.error.message : "Try again in a moment."}
            />
          ) : null}

          {!attachmentsQuery.isLoading && !attachmentsQuery.isError && (attachmentsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No attachments" description="Upload a photo or document for this case." />
          ) : null}

          <ul className="space-y-2">
            {attachmentsQuery.data?.map((attachment: CaseAttachment) => (
              <li key={attachment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{attachment.originalName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(attachment.sizeBytes)} · {formatDateTime(attachment.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    render={<a href={casesApi.attachmentUrl(id, attachment.id)} target="_blank" rel="noreferrer" />}
                  >
                    <DownloadSimple data-icon="inline-start" aria-hidden />
                    Download
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete ${attachment.originalName}`}
                    disabled={deleteAttachmentMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete attachment "${attachment.originalName}"?`)) {
                        deleteAttachmentMutation.mutate(attachment.id)
                      }
                    }}
                  >
                    <Trash data-icon="inline-start" aria-hidden />
                    Delete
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
            Notes
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">AI follow-up suggestion</p>
                <p className="text-xs text-muted-foreground">Generate a draft note. You can edit before adding.</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={followUpMutation.isPending}
                onClick={() => followUpMutation.mutate({ summary: item.summary, category: item.category })}
              >
                <Sparkle data-icon="inline-start" aria-hidden />
                {followUpMutation.isPending ? "Suggesting…" : "Suggest follow-up"}
              </Button>
            </div>

            {followUpMutation.isError ? (
              <p className="text-xs text-destructive" role="alert">
                {followUpMutation.error instanceof Error ? followUpMutation.error.message : "Could not generate a suggestion."}
              </p>
            ) : null}

            {followUpMutation.data ? (
              <div className="space-y-2 rounded-md border bg-background p-3">
                <p className="text-sm whitespace-pre-wrap">{followUpMutation.data.suggestion}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">Provider: {followUpMutation.data.provider}</p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const suggestion = followUpMutation.data?.suggestion
                      if (!suggestion) return
                      setNote((current) => (current.trim() ? `${current.trim()}\n\n${suggestion}` : suggestion))
                    }}
                  >
                    Insert into note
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
              placeholder="Add a follow-up note…"
              aria-label="New note"
              rows={3}
            />
            {addNote.isError ? (
              <p className="text-xs text-destructive" role="alert">
                {addNote.error instanceof Error ? addNote.error.message : "Could not add note. Your draft is still here."}
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={!note.trim() || addNote.isPending}>
                <PaperPlaneTilt data-icon="inline-start" aria-hidden />
                {addNote.isPending ? "Adding…" : "Add note"}
              </Button>
            </div>
          </form>

          {notesQuery.isLoading ? <LoadingState label="Loading notes…" /> : null}

          {notesQuery.isError ? (
            <ErrorState title="Could not load notes" description="Try again in a moment." />
          ) : null}

          {!notesQuery.isLoading && !notesQuery.isError && (notesQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No notes yet" description="Add the first follow-up note above." />
          ) : null}

          <ul className="space-y-3">
            {notesQuery.data?.map((entry, index) => (
              <li key={`${entry.createdAt}-${index}`} className="rounded-lg border p-3">
                <p className="text-sm whitespace-pre-wrap">{entry.note}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {entry.userName ?? "Teammate"} · {formatDateTime(entry.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Timeline</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {timelineQuery.isLoading ? <LoadingState label="Loading timeline…" /> : null}
          {timelineQuery.isError ? <ErrorState title="Could not load timeline" description="Try again in a moment." /> : null}
          {!timelineQuery.isLoading && !timelineQuery.isError && (timelineQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No timeline yet" description="Case activity will appear here." />
          ) : null}
          <ul className="space-y-2">
            {timelineQuery.data?.map((event) => (
              <li key={event.id} className="rounded-lg border p-3">
                <p className="text-sm font-medium">{event.message || caseEventLabel(event)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {caseEventLabel(event)} · {event.actorName ?? "System"} · {formatDateTime(event.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
