"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import {
  Warning,
  Clock,
  UserCircleCheck,
  FolderOpen,
  ShieldWarning,
  MapTrifold,
  Plus,
  ArrowRight,
} from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { EmptyState, ErrorState, LoadingState, formatDateTime } from "@/components/states"
import { StatusBadge, UrgencyBadge } from "@/components/case-badges"
import { useAuth } from "@/lib/auth"
import { casesApi, dashboardApi } from "@/lib/api"
import { localizeCount, useI18n } from "@/lib/i18n"

function StatCard({
  label,
  value,
  icon: Icon,
  tone = "default",
  href,
}: {
  label: string
  value: number | string
  icon: React.ComponentType<{ className?: string }>
  tone?: "default" | "danger" | "warning"
  href?: string
}) {
  const toneClass =
    tone === "danger"
      ? "bg-destructive/10 text-destructive"
      : tone === "warning"
        ? "bg-warning/10 text-warning"
        : "bg-primary/10 text-primary"

  const content = (
    <Card className={href ? "h-full transition-colors hover:bg-muted/50" : "h-full"}>
      <CardContent className="flex items-center gap-3 py-4">
        <div className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
          <Icon className="size-5" aria-hidden />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className="mt-0.5 text-2xl font-semibold leading-none tabular-nums">{value}</p>
        </div>
      </CardContent>
    </Card>
  )

  if (href) {
    return (
      <Link href={href} className="block h-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {content}
      </Link>
    )
  }

  return content
}

export default function DashboardPage() {
  const { user } = useAuth()
  const { t, locale } = useI18n()
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["dashboard", "summary"],
    queryFn: dashboardApi.summary,
  })

  const isLead = user?.role === "team_lead"

  const queueQuery = useQuery({
    queryKey: ["cases", "queue", user?.role],
    queryFn: () => casesApi.list({ limit: 5 }),
    enabled: Boolean(user),
  })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {isLead ? t("dashboard.team_overview") : t("dashboard.my_dashboard")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {isLead ? t("dashboard.team_subtitle") : t("dashboard.my_subtitle")}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("dashboard.stale_note")}
        </p>
      </div>

      <section aria-label={t("dashboard.aria_quick_actions")} className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-3 sm:max-w-xl">
        <Button variant="outline" className="h-auto min-h-11 w-full justify-center gap-2 px-3 py-2" render={<Link href="/cases/new" />}>
          <Plus className="size-4" aria-hidden />
          <span className="text-sm font-medium">{t("dashboard.new_case")}</span>
        </Button>
        <Button variant="outline" className="h-auto min-h-11 w-full justify-center gap-2 px-3 py-2" render={<Link href="/safety/new" />}>
          <ShieldWarning className="size-4" aria-hidden />
          <span className="text-sm font-medium">{t("dashboard.safety_report")}</span>
        </Button>
        <Button variant="outline" className="h-auto min-h-11 w-full justify-center gap-2 px-3 py-2" render={<Link href="/map" />}>
          <MapTrifold className="size-4" aria-hidden />
          <span className="text-sm font-medium">{t("dashboard.open_map")}</span>
        </Button>
      </section>

      {isLoading ? <LoadingState label={t("dashboard.loading_summary")} /> : null}

      {isError ? (
        <ErrorState
          title={t("dashboard.summary_error")}
          description={t("dashboard.summary_error_desc")}
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      ) : null}

      {data && data.role === "volunteer" ? (
        <section aria-label={t("dashboard.aria_your_numbers")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={t("dashboard.high_urgency")} value={localizeCount(locale, data.highUrgencyCount)} icon={Warning} tone="danger" href="/cases" />
          <StatCard label={t("dashboard.stale_cases")} value={localizeCount(locale, data.staleCaseCount)} icon={Clock} tone="warning" href="/cases" />
          <StatCard label={t("dashboard.assigned_to_me")} value={localizeCount(locale, data.assignedToMeCount)} icon={UserCircleCheck} href="/cases" />
          <StatCard label={t("dashboard.recent_cases")} value={localizeCount(locale, data.recentCaseCount)} icon={FolderOpen} href="/cases" />
        </section>
      ) : null}

      {data && data.role === "team_lead" ? (
        <section aria-label={t("dashboard.aria_team_numbers")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={t("dashboard.high_urgency")} value={localizeCount(locale, data.highUrgencyCount)} icon={Warning} tone="danger" href="/cases" />
          <StatCard label={t("dashboard.stale_cases")} value={localizeCount(locale, data.staleCaseCount)} icon={Clock} tone="warning" href="/cases" />
          <StatCard label={t("dashboard.unassigned")} value={localizeCount(locale, data.unassignedCount)} icon={UserCircleCheck} href="/cases" />
          <StatCard label={t("dashboard.recent_safety")} value={localizeCount(locale, data.recentSafetyCount)} icon={ShieldWarning} href="/safety" />
        </section>
      ) : null}

      {data ? (
        <Card>
          <CardContent className="py-4 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{t("dashboard.handover")}</span> {localizeCount(locale, data.assignedToMeUnresolvedCount ?? 0)} {t("dashboard.assigned_unresolved")} · {localizeCount(locale, data.overdueContactCount ?? 0)} {t("dashboard.overdue_contact")} · {localizeCount(locale, data.staleCaseCount ?? 0)} {t("dashboard.stale_72h")}
          </CardContent>
        </Card>
      ) : null}

      <section aria-label={t("dashboard.aria_case_queue")} className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">{t("dashboard.case_queue")}</h2>
          <Button variant="ghost" size="sm" render={<Link href="/cases" />}>
            {t("dashboard.view_all")} <ArrowRight data-icon="inline-end" aria-hidden />
          </Button>
        </div>
        {queueQuery.isLoading ? <LoadingState label={t("dashboard.loading_queue")} /> : null}
        {queueQuery.isError ? (
          <ErrorState
            title={t("dashboard.queue_error")}
            description={t("dashboard.queue_error_desc")}
            action={
              <Button variant="outline" size="sm" onClick={() => void queueQuery.refetch()}>
                {t("action.retry")}
              </Button>
            }
          />
        ) : null}
        {queueQuery.data && queueQuery.data.items.length === 0 ? (
          <EmptyState
            title={t("dashboard.queue_clear")}
            description={isLead ? t("dashboard.queue_clear_lead") : t("dashboard.queue_clear_vol")}
            action={
              <Button size="sm" render={<Link href="/cases/new" />}>
                {t("dashboard.log_case")}
              </Button>
            }
          />
        ) : null}
        {queueQuery.data && queueQuery.data.items.length > 0 ? (
          <ul className="space-y-2">
            {queueQuery.data.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/cases/${item.id}`}
                  className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate font-medium" title={item.summary}>{item.summary}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.assigneeName ?? t("dashboard.unassigned")} · {formatDateTime(item.createdAt, locale)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <UrgencyBadge urgency={item.urgency} />
                    <StatusBadge status={item.status} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  )
}
