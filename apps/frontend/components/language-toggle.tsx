"use client"

import { Translate } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n()
  const next = locale === "en" ? "bn" : "en"

  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-11 min-h-11 min-w-11 px-2.5"
      aria-label={next === "bn" ? t("language.switch_to_bengali") : t("language.switch_to_english")}
      onClick={() => setLocale(next)}
    >
      <Translate className="size-5" aria-hidden />
      <span className="hidden text-xs font-medium sm:inline">{next === "bn" ? "বাংলা" : "English"}</span>
    </Button>
  )
}
