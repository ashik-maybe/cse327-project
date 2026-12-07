"use client"

import { useDeferredValue, useState } from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { useSearchParams } from "next/navigation"
import { MagnifyingGlass, Plus, MapPin, CaretLeft, CaretRight } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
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
import { casesApi, type CaseRecord } from "@/lib/api"
import { usePendingCount } from "@/lib/offline"
import { intlLocale, useI18n } from "@/lib/i18n"

const PAGE_SIZE = 10

function formatDate(value: string | undefined, locale: string) {
  if (!value) return ""
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(
    new Date(value)
  )
}

function CaseRow({ item, now }: { item: CaseRecord; now: number }) {
  const { t, locale } = useI18n()
  const overdue = item.nextContactAt ? new Date(item.nextContactAt).getTime() < now && item.status !== "resolved" : false
  return (
    <li>
      <Link
        href={`/cases/${item.id}`}
        className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p className="line-clamp-2 font-medium">{item.summary}</p>
            <div className="flex flex-wrap items-center gap-2">
              <CategoryLabel category={item.category} />
              {item.locationName ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <MapPin className="size-3" aria-hidden />
                  {item.locationName}
                </span>
              ) : null}
              {item.createdAt ? <span className="text-xs text-muted-foreground">{formatDate(item.createdAt, locale)}</span> : null}
              {overdue ? <span className="text-xs font-medium text-amber-700 dark:text-amber-300">{t("cases.overdue_contact")}</span> : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <UrgencyBadge urgency={item.urgency} />
            <StatusBadge status={item.status} />
          </div>
        </div>
      </Link>
    </li>
  )
}

export default function CasesPage() {
  const { user } = useAuth()
  const { t, locale } = useI18n()
  const searchParams = useSearchParams()
  const [now] = useState(() => Date.now())
  const [q, setQ] = useState(() => searchParams.get("q") ?? "")
  const [status, setStatus] = useState<string>(() => searchParams.get("status") ?? "all")
  const [urgency, setUrgency] = useState<string>(() => searchParams.get("urgency") ?? "all")
  const [category, setCategory] = useState<string>(() => searchParams.get("category") ?? "all")
  const [assignedTo, setAssignedTo] = useState<string>(() => searchParams.get("assignedTo") ?? "all")
  const [overdue, setOverdue] = useState<boolean>(() => searchParams.get("overdue") === "true")
  const [stale, setStale] = useState<boolean>(() => searchParams.get("stale") === "true")
  const [page, setPage] = useState(1)
  const pendingCount = usePendingCount(user?.id)

  const deferredQ = useDeferredValue(q)
  const scope = user?.role === "team_lead" ? "team" : "mine"

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["cases", { q: deferredQ, status, urgency, category, assignedTo, overdue, stale, page, scope }],
    queryFn: () =>
      casesApi.list({
        scope,
        q: deferredQ || undefined,
        status: status === "all" ? undefined : status,
        urgency: urgency === "all" ? undefined : urgency,
        category: category === "all" ? undefined : category,
        assignedTo: assignedTo === "all" ? undefined : assignedTo,
        overdue: overdue || undefined,
        stale: stale || undefined,
        page,
        limit: PAGE_SIZE,
      }),
    placeholderData: (previous) => previous,
  })

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  function resetPage() {
    setPage(1)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("cases.title")}</h1>
          <p className="text-sm text-muted-foreground">
            {user?.role === "team_lead" ? t("cases.subtitle_lead") : t("cases.subtitle_vol")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pendingCount > 0 ? (
            <span
              className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300"
              title={t("cases.pending_title")}
              aria-label={`${pendingCount} ${t("cases.pending")}. ${t("cases.pending_title")}`}
              role="status"
              aria-atomic="true"
            >
              {pendingCount} {t("cases.pending")}
            </span>
          ) : null}
          <Button
            variant="outline"
            onClick={() => {
              const params = {
                scope,
                q: deferredQ || undefined,
                status: status === "all" ? undefined : status,
                urgency: urgency === "all" ? undefined : urgency,
                category: category === "all" ? undefined : category,
                assignedTo: assignedTo === "all" ? undefined : assignedTo,
                overdue: overdue || undefined,
                stale: stale || undefined,
              }
              window.open(casesApi.exportUrl(params, "redacted"), "_blank", "noopener,noreferrer")
            }}
          >
            {t("cases.export_redacted")}
          </Button>
          {user?.role === "team_lead" ? (
            <Button
              variant="ghost"
              onClick={() => {
                const params = {
                  scope,
                  q: deferredQ || undefined,
                  status: status === "all" ? undefined : status,
                  urgency: urgency === "all" ? undefined : urgency,
                  category: category === "all" ? undefined : category,
                  assignedTo: assignedTo === "all" ? undefined : assignedTo,
                  overdue: overdue || undefined,
                  stale: stale || undefined,
                }
                window.open(casesApi.exportUrl(params, "full"), "_blank", "noopener,noreferrer")
              }}
            >
              {t("cases.export_full")}
            </Button>
          ) : null}
          <Button render={<Link href="/cases/new" />}>
            <Plus data-icon="inline-start" aria-hidden />
            {t("cases.new_case")}
          </Button>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <div className="relative">
          <MagnifyingGlass className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={q}
            onChange={(event) => {
              setQ(event.target.value)
              resetPage()
            }}
            placeholder={t("cases.search_placeholder")}
            aria-label={t("cases.search_aria")}
            className="pl-8"
          />
        </div>

        <Select
          value={status}
          onValueChange={(value) => {
            setStatus(value ?? "all")
            resetPage()
          }}
        >
          <SelectTrigger className="w-full sm:w-36" aria-label={t("cases.filter_status")}>
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("cases.all_statuses")}</SelectItem>
            <SelectItem value="new">{t("status.new")}</SelectItem>
            <SelectItem value="in_progress">{t("status.in_progress")}</SelectItem>
            <SelectItem value="referred">{t("status.referred")}</SelectItem>
            <SelectItem value="resolved">{t("status.resolved")}</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={urgency}
          onValueChange={(value) => {
            setUrgency(value ?? "all")
            resetPage()
          }}
        >
          <SelectTrigger className="w-full sm:w-36" aria-label={t("cases.filter_urgency")}>
            <SelectValue placeholder="Urgency" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("cases.all_urgency")}</SelectItem>
            <SelectItem value="low">{t("urgency.low")}</SelectItem>
            <SelectItem value="medium">{t("urgency.medium")}</SelectItem>
            <SelectItem value="high">{t("urgency.high")}</SelectItem>
            <SelectItem value="critical">{t("urgency.critical")}</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={category}
          onValueChange={(value) => {
            setCategory(value ?? "all")
            resetPage()
          }}
        >
          <SelectTrigger className="w-full sm:w-36" aria-label={t("cases.filter_category")}>
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("cases.all_categories")}</SelectItem>
            <SelectItem value="shelter">{t("category.shelter")}</SelectItem>
            <SelectItem value="protection">{t("category.protection")}</SelectItem>
            <SelectItem value="food">{t("category.food")}</SelectItem>
            <SelectItem value="wash">{t("category.wash")}</SelectItem>
            <SelectItem value="health">{t("category.health")}</SelectItem>
            <SelectItem value="other">{t("category.other")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="min-h-11" aria-pressed={assignedTo === "me"} variant={assignedTo === "me" ? "default" : "outline"} onClick={() => { setAssignedTo((v) => (v === "me" ? "all" : "me")); resetPage() }}>
          {t("cases.assigned_to_me")}
        </Button>
        <Button size="sm" className="min-h-11" aria-pressed={overdue} variant={overdue ? "default" : "outline"} onClick={() => { setOverdue((v) => !v); resetPage() }}>
          {t("cases.overdue_contact")}
        </Button>
        <Button size="sm" className="min-h-11" aria-pressed={stale} variant={stale ? "default" : "outline"} onClick={() => { setStale((v) => !v); resetPage() }}>
          {t("cases.stale_72h")}
        </Button>
      </div>

      {isLoading ? <LoadingState label={t("cases.loading")} /> : null}

      {isError ? (
        <ErrorState
          title={t("cases.error")}
          description={t("cases.error_desc")}
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      ) : null}

      {!isLoading && !isError && items.length === 0 ? (
        <EmptyState
          title={deferredQ || status !== "all" || urgency !== "all" || category !== "all" ? t("cases.none_matching") : t("cases.none_yet")}
          description={
            deferredQ || status !== "all" || urgency !== "all" || category !== "all"
              ? t("cases.none_matching_desc")
              : t("cases.none_yet_desc")
          }
          action={
            <Button size="sm" render={<Link href="/cases/new" />}>
              {t("dashboard.log_case")}
            </Button>
          }
        />
      ) : null}

      {items.length > 0 ? (
        <Card>
          <CardContent className="p-2">
            <ul className="space-y-2" aria-busy={isFetching}>
              {items.map((item) => (
                <CaseRow key={item.id} item={item} now={now} />
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {total > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {t("cases.total")
              .replace("{count}", new Intl.NumberFormat(intlLocale(locale)).format(total))
              .replace("{plural}", total === 1 ? "" : "s")
              .replace("{page}", new Intl.NumberFormat(intlLocale(locale)).format(page))
              .replace("{pages}", new Intl.NumberFormat(intlLocale(locale)).format(totalPages))}
          </p>
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              className="min-h-11"
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              <CaretLeft data-icon="inline-start" aria-hidden />
              {t("cases.previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            >
              {t("cases.next")}
              <CaretRight data-icon="inline-end" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
