"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { createSafetySchema } from "@campbridge/shared"
import { ArrowLeft, Eraser } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ErrorSummary } from "@/components/error-summary"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { apiErrorText, aiApi, safetyApi } from "@/lib/api"
import { localizeCount, pluralCategory, useI18n } from "@/lib/i18n"

type Values = z.infer<typeof createSafetySchema>

export default function NewSafetyReportPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { t, locale } = useI18n()
  const form = useForm<Values>({
    resolver: zodResolver(createSafetySchema),
    defaultValues: { incidentType: "other", urgency: "medium", anonymizedDescription: "", storeOriginal: false },
  })
  const incidentType = useWatch({ control: form.control, name: "incidentType" })
  const urgency = useWatch({ control: form.control, name: "urgency" })
  const anonymizedDescription = useWatch({ control: form.control, name: "anonymizedDescription" }) ?? ""
  const [sourceText, setSourceText] = useState("")
  const [redactionCount, setRedactionCount] = useState<number | null>(null)
  const [anonymizeProvider, setAnonymizeProvider] = useState<string | null>(null)
  const [aiCleanup, setAiCleanup] = useState(false)
  const [consentError, setConsentError] = useState<string | null>(null)
  const [submitAttempt, setSubmitAttempt] = useState(0)
  const isDirty = sourceText.trim().length > 0 || anonymizedDescription.trim().length > 0

  useEffect(() => {
    if (!isDirty) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [isDirty])

  const anonymize = useMutation({
    mutationFn: (text: string) => aiApi.anonymize({ text, useAi: aiCleanup }),
    onSuccess: (data) => {
      form.setValue("anonymizedDescription", data.anonymizedText, { shouldValidate: true })
      setRedactionCount(data.redactionCount)
      setAnonymizeProvider(data.provider)
    },
  })
  const anonymizeError = anonymize.error ? apiErrorText(anonymize.error, t, t("safety.anonymize_error")) : null
  const create = useMutation({
    mutationFn: safetyApi.create,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["safety"] })
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "summary"] })
      router.replace("/safety")
    },
  })
  const error = create.error ? apiErrorText(create.error, t, t("safety.save_error")) : null

  const safetyErrors = form.formState.errors
  const safetyErrorItems: Array<{ id: string; message: string }> = []
  if (safetyErrors.anonymizedDescription) {
    safetyErrorItems.push({ id: "anonymizedDescription", message: String(safetyErrors.anonymizedDescription.message ?? "Description is required") })
  }
  if (safetyErrors.originalDescription) {
    safetyErrorItems.push({ id: "sourceText", message: String(safetyErrors.originalDescription.message ?? "Original note is required") })
  }
  if (consentError && !safetyErrors.originalDescription) {
    safetyErrorItems.push({ id: "sourceText", message: consentError })
  }
  if (safetyErrors.occurredAt) {
    safetyErrorItems.push({ id: "occurredAt", message: String(safetyErrors.occurredAt.message ?? "Invalid date and time") })
  }

  const handleSubmit = (values: Values) => {
    setConsentError(null)
    if (values.storeOriginal && !sourceText.trim()) {
      setConsentError(t("safety.original_required"))
      return
    }
    create.mutate({
      ...values,
      occurredAt: values.occurredAt ? new Date(values.occurredAt).toISOString() : undefined,
      ...(values.storeOriginal
        ? { originalDescription: sourceText.trim() }
        : { storeOriginal: false, originalDescription: undefined }),
    })
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2"
        render={<Link href="/safety" />}
        onClick={(e) => {
          if (isDirty && !window.confirm(t("safety.unsaved_confirm"))) {
            e.preventDefault()
          }
        }}
      >
        <ArrowLeft data-icon="inline-start" aria-hidden /> {t("safety.back_to_safety")}
      </Button>
      <Card>
        <CardHeader><CardTitle>{t("safety.new_report")}</CardTitle></CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit(
              (values) => {
                setSubmitAttempt((n) => n + 1)
                handleSubmit(values)
              },
              () => {
                setSubmitAttempt((n) => n + 1)
              },
            )}
            noValidate
          >
            <ErrorSummary
              title={t("form.error_summary_title")}
              errors={safetyErrorItems}
              focusKey={submitAttempt}
            />
            <div className="space-y-1.5">
              <Label htmlFor="incidentType">{t("safety.incident_type")} <span aria-hidden="true" className="text-destructive">*</span></Label>
              <Select value={incidentType} onValueChange={(value) => { if (value) form.setValue("incidentType", value as Values["incidentType"], { shouldValidate: true }) }}>
                <SelectTrigger id="incidentType" aria-required="true">
                  <SelectValue>
                    {({ threat: t("safety.type_threat"), harassment: t("safety.type_harassment"), other: t("safety.type_other") } as Record<string, string>)[incidentType ?? ""] ?? incidentType}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="threat">{t("safety.type_threat")}</SelectItem>
                  <SelectItem value="harassment">{t("safety.type_harassment")}</SelectItem>
                  <SelectItem value="other">{t("safety.type_other")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="urgency">{t("safety.urgency_label")} <span aria-hidden="true" className="text-destructive">*</span></Label>
              <Select value={urgency} onValueChange={(value) => { if (value) form.setValue("urgency", value as Values["urgency"], { shouldValidate: true }) }}>
                <SelectTrigger id="urgency" aria-required="true">
                  <SelectValue>
                    {({ low: t("urgency.low"), medium: t("urgency.medium"), high: t("urgency.high"), critical: t("urgency.critical") } as Record<string, string>)[urgency ?? ""] ?? urgency}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t("urgency.low")}</SelectItem>
                  <SelectItem value="medium">{t("urgency.medium")}</SelectItem>
                  <SelectItem value="high">{t("urgency.high")}</SelectItem>
                  <SelectItem value="critical">{t("urgency.critical")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 rounded-md border bg-muted/30 p-3">
              <Label htmlFor="sourceText">{t("safety.original_note")}</Label>
              <Textarea
                id="sourceText"
                rows={4}
                placeholder={t("safety.original_note_hint")}
                value={sourceText}
                onChange={(event) => setSourceText(event.target.value)}
              />
              <label htmlFor="aiCleanup" className="flex items-start gap-2 text-sm">
                <input
                  id="aiCleanup"
                  type="checkbox"
                  className="mt-0.5"
                  checked={aiCleanup}
                  onChange={(event) => setAiCleanup(event.target.checked)}
                />
                <span>
                  {t("safety.ai_cleanup_label")}
                  <span className="block text-xs text-muted-foreground">{t("safety.ai_cleanup_hint")}</span>
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={anonymize.isPending || sourceText.trim().length === 0}
                  onClick={() => anonymize.mutate(sourceText.trim())}
                >
                  <Eraser data-icon="inline-start" aria-hidden />
                  {anonymize.isPending ? t("safety.anonymizing") : t("safety.anonymize_preview")}
                </Button>
                {redactionCount !== null ? (
                  <span className="text-xs text-muted-foreground">
                    {localizeCount(locale, redactionCount)} {pluralCategory(locale, redactionCount) === "one" ? t("safety.redaction") : t("safety.redactions")}
                    {anonymizeProvider ? ` · ${t("safety.provider_label")}: ${anonymizeProvider}` : ""}
                  </span>
                ) : null}
              </div>
              {anonymizeError ? (
                <Alert variant="destructive">
                  <AlertDescription>{anonymizeError}</AlertDescription>
                </Alert>
              ) : null}
              <label htmlFor="storeOriginal" className="flex items-start gap-2 text-sm">
                <input id="storeOriginal" type="checkbox" className="mt-0.5" {...form.register("storeOriginal")} />
                <span>
                  {t("safety.save_original")}
                  <span className="block text-xs text-muted-foreground">{t("safety.save_original_hint")}</span>
                </span>
              </label>
              {consentError ? <p className="text-xs text-destructive" role="alert">{consentError}</p> : null}
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{t("safety.privacy_label")}</span> {t("safety.privacy_note")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="anonymizedDescription">{t("safety.anonymized_description")} <span aria-hidden="true" className="text-destructive">*</span></Label>
              <Textarea
                id="anonymizedDescription"
                rows={6}
                aria-required="true"
                aria-invalid={Boolean(form.formState.errors.anonymizedDescription)}
                aria-describedby={form.formState.errors.anonymizedDescription ? "anonymizedDescription-error" : undefined}
                {...form.register("anonymizedDescription")}
              />
              {form.formState.errors.anonymizedDescription ? <p id="anonymizedDescription-error" className="text-xs text-destructive">{form.formState.errors.anonymizedDescription.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="approximateLocation">{t("safety.approximate_location")}</Label>
              <Input id="approximateLocation" {...form.register("approximateLocation")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="occurredAt">{t("safety.occurred_at")}</Label>
              <Input
                id="occurredAt"
                type="datetime-local"
                aria-invalid={Boolean(form.formState.errors.occurredAt)}
                aria-describedby={form.formState.errors.occurredAt ? "occurredAt-error" : undefined}
                {...form.register("occurredAt", {
                  setValueAs: (v) => {
                    if (v === "" || v == null) return undefined
                    const d = new Date(v)
                    return Number.isNaN(d.getTime()) ? v : d.toISOString()
                  },
                })}
              />
              {form.formState.errors.occurredAt ? <p id="occurredAt-error" className="text-xs text-destructive" role="alert">{String(form.formState.errors.occurredAt.message ?? "Invalid date and time")}</p> : null}
            </div>
            {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
            <Button type="submit" disabled={create.isPending}>{create.isPending ? t("safety.saving") : t("safety.submit")}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
