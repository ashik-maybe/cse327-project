"use client"

import { cn } from "@/lib/utils"
import { useI18n, type MessageKey } from "@/lib/i18n"

const STATUS_STYLES: Record<string, string> = {
  // case statuses
  new: "border-chart-3/30 bg-chart-3/10 text-chart-3",
  in_progress: "border-warning/30 bg-warning/10 text-warning",
  referred: "border-primary/30 bg-primary/10 text-primary",
  resolved: "border-success/30 bg-success/10 text-success",
  // safety statuses
  acknowledged: "border-chart-3/30 bg-chart-3/10 text-chart-3",
  needs_follow_up: "border-warning/30 bg-warning/10 text-warning",
  safe: "border-success/30 bg-success/10 text-success",
}

const URGENCY_STYLES: Record<string, string> = {
  low: "border-border bg-muted text-muted-foreground",
  medium: "border-warning/30 bg-warning/10 text-warning",
  high: "border-chart-5/30 bg-chart-5/10 text-chart-5",
  critical: "border-destructive/30 bg-destructive/10 text-destructive",
}

export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n()
  const key = `status.${status}` as MessageKey
  const label = STATUS_STYLES[status] ? t(key) : status
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
        STATUS_STYLES[status] ?? STATUS_STYLES.new
      )}
    >
      {label}
    </span>
  )
}

export function UrgencyBadge({ urgency }: { urgency: string }) {
  const { t } = useI18n()
  const key = `urgency.${urgency}` as MessageKey
  const label = URGENCY_STYLES[urgency] ? t(key) : urgency
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
        URGENCY_STYLES[urgency] ?? URGENCY_STYLES.low
      )}
    >
      {label}
    </span>
  )
}

export function CategoryLabel({ category }: { category: string }) {
  const { t } = useI18n()
  const key = `category.${category}` as MessageKey
  const label = category === "wash" ? t("category.wash") : (["shelter","protection","food","health","other"].includes(category) ? t(key) : category.charAt(0).toUpperCase() + category.slice(1))
  return <span className="whitespace-nowrap text-xs font-medium text-muted-foreground">{label}</span>
}
