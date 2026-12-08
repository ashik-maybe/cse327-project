"use client"

import Link from "next/link"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { safetyApi, type SafetyRecord } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { Card, CardContent } from "@/components/ui/card"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { formatDateTime } from "@/components/states"
import { StatusBadge, UrgencyBadge } from "@/components/case-badges"
import { useI18n } from "@/lib/i18n"

const SAFETY_STATUSES = ["new", "acknowledged", "in_progress", "needs_follow_up", "resolved", "safe"] as const

export default function SafetyPage() {
  const { user } = useAuth()
  const { t, locale } = useI18n()
  const isLead = user?.role === "team_lead"
  const queryClient = useQueryClient()
  const [pendingSafetyIds, setPendingSafetyIds] = useState<string[]>([])
  const markSafetyPending = (id: string) =>
    setPendingSafetyIds((current) => (current.includes(id) ? current : [...current, id]))
  const clearSafetyPending = (id: string) =>
    setPendingSafetyIds((current) => current.filter((pendingId) => pendingId !== id))
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["safety", "reports"],
    queryFn: () => safetyApi.list({}).then((r) => r.items),
  })

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: SafetyRecord["status"] }) =>
      safetyApi.updateStatus(id, status),
    onMutate: ({ id }) => {
      markSafetyPending(id)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["safety"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
    onSettled: (_data, _error, variables) => {
      if (variables) clearSafetyPending(variables.id)
    },
  })

  const quickAction = useMutation({
    mutationFn: ({ id, input }: { id: string; input: { status?: SafetyRecord["status"]; needsFollowUp?: boolean } }) =>
      safetyApi.update(id, input),
    onMutate: ({ id }) => {
      markSafetyPending(id)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["safety"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
    },
    onSettled: (_data, _error, variables) => {
      if (variables) clearSafetyPending(variables.id)
    },
  })

  const statusError = updateStatus.isError ? t("safety.status_update_error") : null

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t("safety.title")}</h1>
      <p className="text-sm text-muted-foreground">
        {t("safety.subtitle")}
      </p>

      {isLoading ? <LoadingState label={t("safety.loading")} /> : null}

      {isError ? (
        <ErrorState
          title={t("safety.error")}
          description={t("safety.error_desc")}
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      ) : null}

      {data && data.length === 0 ? (
        <EmptyState
          title={t("safety.none")}
          description={t("safety.none_desc")}
          action={
            <Button size="sm" render={<Link href="/safety/new" />}>
              {t("safety.create")}
            </Button>
          }
        />
      ) : null}

      {statusError ? (
        <Alert variant="destructive">
          <AlertDescription>{statusError}</AlertDescription>
        </Alert>
      ) : null}

      {data && data.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.map((report) => {
            const rowPending = pendingSafetyIds.includes(report.id)
            return (
            <Card key={report.id} className="border-dashed border-muted/30" aria-busy={rowPending}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">{t(`safety.type_${report.incidentType}`)}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <UrgencyBadge urgency={report.urgency} />
                      <StatusBadge status={report.status} />
                    </div>
                  </div>
                  <Button size="sm" variant="outline" className="min-h-11" render={<Link href={`/safety/${report.id}`} />}>{t("common.open")}</Button>
                </div>
                <p className="text-xs text-muted-foreground">{formatDateTime(report.createdAt, locale)}</p>
                {isLead ? (
                  <div className="space-y-2 pt-1">
                    <Select
                      value={report.status}
                      onValueChange={(value) => {
                        if (!value) return
                        updateStatus.mutate({ id: report.id, status: value as SafetyRecord["status"] })
                      }}
                    >
                      <SelectTrigger aria-label={t("safety.report_status_aria")} className="w-full" disabled={rowPending}>
                        <SelectValue>
                          {SAFETY_STATUSES.includes(report.status as (typeof SAFETY_STATUSES)[number])
                            ? t(`status.${report.status}`)
                            : report.status}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {SAFETY_STATUSES.map((status) => (
                          <SelectItem key={status} value={status}>
                            {t(`status.${status}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" className="min-h-11" disabled={rowPending} onClick={() => quickAction.mutate({ id: report.id, input: { status: "safe", needsFollowUp: false } })}>{t("safety.mark_safe")}</Button>
                      <Button size="sm" variant="outline" className="min-h-11" disabled={rowPending} onClick={() => quickAction.mutate({ id: report.id, input: { status: "needs_follow_up", needsFollowUp: true } })}>{t("safety.needs_follow_up")}</Button>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}