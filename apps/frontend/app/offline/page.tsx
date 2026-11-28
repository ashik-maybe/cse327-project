"use client"

import Link from "next/link"
import { useI18n } from "@/lib/i18n"

export default function OfflinePage() {
  const { t } = useI18n()
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">{t("offline.title")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {t("offline.desc")}
      </p>
      <Link className="text-sm font-medium underline underline-offset-4" href="/">
        {t("offline.try_again")}
      </Link>
    </main>
  )
}
