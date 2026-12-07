"use client"

import Link from "next/link"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

export default function OfflinePage() {
  const { t } = useI18n()
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">{t("offline.title")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {t("offline.desc")}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" onClick={() => window.location.reload()}>
          {t("offline.reload")}
        </Button>
        <Button variant="outline" render={<Link href="/dashboard" />}>
          {t("offline.go_dashboard")}
        </Button>
      </div>
    </main>
  )
}
