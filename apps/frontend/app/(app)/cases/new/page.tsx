"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { z } from "zod"
import { createCaseSchema } from "@campbridge/shared"
import { ArrowLeft, Crosshair, Microphone, Paperclip, PaperPlaneTilt, Sparkle, Stop, Trash } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { ErrorSummary } from "@/components/error-summary"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ApiError, apiErrorText, aiApi, casesApi, healthApi, type CaseIntakeInput, type CaseIntakeResponse } from "@/lib/api"
import { enqueueCase, newId } from "@/lib/offline"
import { useAuth } from "@/lib/auth"
import { intlLocale, useI18n } from "@/lib/i18n"
import {
  MAX_AUDIO_BASE64_CHARS,
  isAudioBase64WithinLimit,
  type VoiceRecorder,
} from "@/lib/voice"

type VoiceModule = typeof import("@/lib/voice")

let voiceModPromise: Promise<VoiceModule> | null = null
function getVoiceMod(): Promise<VoiceModule> {
  voiceModPromise ??= import("@/lib/voice")
  return voiceModPromise
}

type CaseValues = z.infer<typeof createCaseSchema>

const SAMPLE_FIXTURES = [
  { id: "sample-1", label: "Shelter roof collapsed (sample)" },
  { id: "sample-2", label: "Mother's fever, no medicine (sample)" },
  { id: "sample-3", label: "Ration not received (sample)" },
] as const

const SAMPLE_LABEL_KEYS: Record<(typeof SAMPLE_FIXTURES)[number]["id"], "cases_new.sample_1" | "cases_new.sample_2" | "cases_new.sample_3"> = {
  "sample-1": "cases_new.sample_1",
  "sample-2": "cases_new.sample_2",
  "sample-3": "cases_new.sample_3",
}

const CATEGORY_KEYS = ["shelter", "protection", "food", "wash", "health", "other"] as const
const URGENCY_KEYS = ["low", "medium", "high", "critical"] as const

const CASE_CATEGORIES = ["shelter", "protection", "food", "wash", "health", "other"] as const
const CASE_URGENCIES = ["low", "medium", "high", "critical"] as const

type VoiceStatus = "idle" | "recording" | "ready" | "analyzing" | "error"
type IntakeMode = "text" | "voice"

type VoiceAudio = {
  base64: string
  mimeType: string
  sizeBytes: number
  durationMs?: number
  name?: string
  url: string
}

const ACCEPTED_UPLOAD_EXTENSIONS = [".wav", ".mp3", ".webm", ".ogg", ".m4a", ".mp4"] as const
const ACCEPTED_UPLOAD_MIME_TYPES = new Set<string>([
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "video/mp4",
])

function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0]?.trim().toLowerCase()
}

function mimeTypeFromName(name: string): string | null {
  const lower = name.toLowerCase()
  if (lower.endsWith(".wav")) return "audio/wav"
  if (lower.endsWith(".mp3")) return "audio/mpeg"
  if (lower.endsWith(".webm")) return "audio/webm"
  if (lower.endsWith(".ogg")) return "audio/ogg"
  if (lower.endsWith(".m4a")) return "audio/m4a"
  if (lower.endsWith(".mp4")) return "audio/mp4"
  return null
}

function formatBytes(bytes: number, locale: string): string {
  const fmt = (value: number, maximumFractionDigits: number) =>
    new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits }).format(value)
  if (bytes < 1024) return `${fmt(bytes, 0)} B`
  if (bytes < 1024 * 1024) return `${fmt(bytes / 1024, 1)} KB`
  return `${fmt(bytes / (1024 * 1024), 2)} MB`
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

type Translate = ReturnType<typeof useI18n>["t"]

function recordingErrorMessage(
  error: unknown,
  t: Translate,
  VoiceCaptureErrorClass?: VoiceModule["VoiceCaptureError"] | null,
): string {
  const isVoiceError = VoiceCaptureErrorClass
    ? error instanceof VoiceCaptureErrorClass
    : typeof error === "object" && error !== null && (error as { name?: string }).name === "VoiceCaptureError"
  if (isVoiceError) {
    const code = (error as { code?: string; message?: string }).code
    const message = (error as { message?: string }).message
    switch (code) {
      case "PERMISSION_DENIED":
        return t("cases_new.err_permission")
      case "UNSUPPORTED":
        return t("cases_new.err_unsupported_browser")
      case "TOO_LONG":
        return `${message ?? ""} ${t("cases_new.err_too_long_suffix")}`.trim()
      case "TOO_LARGE":
        return t("cases_new.err_too_large_record")
      case "NO_AUDIO":
        return t("cases_new.err_no_audio")
      case "ALREADY_RECORDING":
        return t("cases_new.err_already_recording")
      case "NOT_RECORDING":
        return t("cases_new.err_not_recording")
      case "RECORDING_FAILED":
        return `${message || t("cases_new.err_recording_failed")} ${t("cases_new.err_recording_failed_suffix")}`
      default:
        return `${t("cases_new.err_recording_failed")} ${t("cases_new.err_recording_failed_suffix")}`
    }
  }
  return `${t("cases_new.err_recording_failed")} ${t("cases_new.err_recording_failed_suffix")}`
}

function audioAnalyzeErrorMessage(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    if (error.code === "TIMEOUT" || error.status === 408) {
      return t("cases_new.err_analyze_timeout")
    }
    if (error.code === "NETWORK_ERROR" || error.status === 0) {
      return t("cases_new.err_analyze_network")
    }
    if (error.code === "RATE_LIMITED" || error.status === 429) {
      return t("cases_new.err_analyze_rate")
    }
    if (error.code === "AI_UNAVAILABLE" || error.message === "AUDIO_REQUIRES_AI") {
      return t("cases_new.err_analyze_unavailable")
    }
    if (
      error.code === "AUDIO_FORMAT_UNSUPPORTED" ||
      error.message === "AUDIO_FORMAT_UNSUPPORTED" ||
      (error.code === "VALIDATION_ERROR" && /wav|mp3|audio/i.test(error.message))
    ) {
      return t("cases_new.err_analyze_format")
    }
    return `${error.message || t("cases_new.err_recording_failed")} ${t("cases_new.err_analyze_failed_suffix")}`
  }
  return t("cases_new.err_analyze_failed_generic")
}

export default function NewCasePage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const { t, locale } = useI18n()
  const [clientId] = useState(() => newId())
  const [coordinatesOpen, setCoordinatesOpen] = useState(false)
  const [queued, setQueued] = useState(false)
  const [queuedMessage, setQueuedMessage] = useState<string | null>(null)
  const [banglaText, setBanglaText] = useState("")
  const [aiResult, setAiResult] = useState<CaseIntakeResponse | null>(null)
  const [aiSource, setAiSource] = useState<string | null>(null)
  const [lastIntakeMode, setLastIntakeMode] = useState<IntakeMode | null>(null)
  const [aiIntakeOpen, setAiIntakeOpen] = useState(false)
  const [submitAttempt, setSubmitAttempt] = useState(0)
  const draftRestoredRef = useRef(false)
  const draftSnapshotRef = useRef<string>(
    JSON.stringify({
      banglaText: "",
      summary: "",
      description: "",
      locationName: "",
      nextContact: "",
      contactValue: "",
    }),
  )

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)")
    if (!mq.matches) return
    const timer = window.setTimeout(() => setAiIntakeOpen(true), 0)
    return () => window.clearTimeout(timer)
  }, [])

  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle")
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [voiceAudio, setVoiceAudio] = useState<VoiceAudio | null>(null)
  const [recordingSupported, setRecordingSupported] = useState<boolean | null>(null)
  const [recordingUnavailableReason, setRecordingUnavailableReason] = useState<string | null>(null)
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [geoLoading, setGeoLoading] = useState(false)
  const [duplicateWarning, setDuplicateWarning] = useState<Array<{ id: string; summary: string; status: string; createdAt?: string }>>([])
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false)
  const [pendingAttachments, setPendingAttachments] = useState<File[]>([])
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [attachmentUploadError, setAttachmentUploadError] = useState<string | null>(null)
  const [attachmentUploading, setAttachmentUploading] = useState(false)
  const [createdCaseId, setCreatedCaseId] = useState<string | null>(null)
  const recorderRef = useRef<VoiceRecorder | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const attachmentInputRef = useRef<HTMLInputElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const analyzeAbortRef = useRef<AbortController | null>(null)

  const form = useForm<CaseValues>({
    resolver: zodResolver(createCaseSchema),
    defaultValues: {
      summary: "",
      description: "",
      category: "shelter",
      urgency: "medium",
      status: "new",
      locationName: "",
      nextContact: "",
      contactChannel: "none",
      contactValue: "",
      contactConsent: false,
      source: "manual",
      aiAssisted: false,
    },
  })
  const category = useWatch({ control: form.control, name: "category" })
  const urgency = useWatch({ control: form.control, name: "urgency" })
  const contactChannel = useWatch({ control: form.control, name: "contactChannel" }) ?? "none"
  const contactConsent = useWatch({ control: form.control, name: "contactConsent" }) ?? false
  const watchedSummary = useWatch({ control: form.control, name: "summary" }) ?? ""
  const watchedDescription = useWatch({ control: form.control, name: "description" }) ?? ""
  const watchedLocationName = useWatch({ control: form.control, name: "locationName" }) ?? ""
  const watchedNextContact = useWatch({ control: form.control, name: "nextContact" }) ?? ""
  const watchedContactValue = useWatch({ control: form.control, name: "contactValue" }) ?? ""
  const isDirty = [banglaText, watchedSummary, watchedDescription].some((v) => v.trim().length > 0)

  useEffect(() => {
    if (draftRestoredRef.current) return
    draftRestoredRef.current = true
    queueMicrotask(() => {
      try {
        const raw = window.localStorage.getItem("campbridge.draft.case-new.v1")
        if (!raw) return
        const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>
        const restored = {
          banglaText: typeof parsed.banglaText === "string" ? parsed.banglaText : "",
          summary: typeof parsed.summary === "string" ? parsed.summary : "",
          description: typeof parsed.description === "string" ? parsed.description : "",
          locationName: typeof parsed.locationName === "string" ? parsed.locationName : "",
          nextContact: typeof parsed.nextContact === "string" ? parsed.nextContact : "",
          contactValue: typeof parsed.contactValue === "string" ? parsed.contactValue : "",
        }
        draftSnapshotRef.current = JSON.stringify(restored)
        if (typeof parsed.banglaText === "string") setBanglaText(parsed.banglaText)
        if (typeof parsed.summary === "string") form.setValue("summary", parsed.summary, { shouldValidate: false })
        if (typeof parsed.description === "string") form.setValue("description", parsed.description, { shouldValidate: false })
        if (typeof parsed.locationName === "string") form.setValue("locationName", parsed.locationName, { shouldValidate: false })
        if (typeof parsed.nextContact === "string") form.setValue("nextContact", parsed.nextContact, { shouldValidate: false })
        if (typeof parsed.contactValue === "string") form.setValue("contactValue", parsed.contactValue, { shouldValidate: false })
      } catch {
        // ignore malformed draft
      }
    })
  }, [form])

  useEffect(() => {
    const serialized = JSON.stringify({
      banglaText,
      summary: watchedSummary,
      description: watchedDescription,
      locationName: watchedLocationName,
      nextContact: watchedNextContact,
      contactValue: watchedContactValue,
    })
    if (serialized === draftSnapshotRef.current) return
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem("campbridge.draft.case-new.v1", serialized)
        draftSnapshotRef.current = serialized
      } catch {
        // ignore storage failures
      }
    }, 500)
    return () => window.clearTimeout(timer)
  }, [banglaText, watchedSummary, watchedDescription, watchedLocationName, watchedNextContact, watchedContactValue])

  useEffect(() => {
    if (!isDirty) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [isDirty])

  const clearVoiceAudio = () => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
    setVoiceAudio(null)
  }

  const addPendingAttachments = (files: FileList | null) => {
    if (!files || files.length === 0) return
    setAttachmentError(null)
    setAttachmentUploadError(null)
    setPendingAttachments((current) => {
      const next = [...current]
      for (const file of Array.from(files)) {
        const exists = next.some((f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)
        if (!exists) next.push(file)
      }
      return next
    })
    if (attachmentInputRef.current) attachmentInputRef.current.value = ""
  }

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((current) => current.filter((_, i) => i !== index))
  }

  // Latest-translate ref for one-shot effects (avoids re-running them on
  // every render when the i18n context value identity changes).
  const translateRef = useRef(t)
  useEffect(() => {
    translateRef.current = t
  }, [t])

  useEffect(() => {
    void healthApi.get()
      .then((h) => setAiConfigured(h.ai === "configured"))
      .catch(() => setAiConfigured(null))
  }, [])

  useEffect(() => {
    void (async () => {
      const voice = await getVoiceMod()
      const supported = voice.canRecordAudio()
      setRecordingSupported(supported)
      if (!supported) {
        const insecure = typeof window !== "undefined" && window.isSecureContext === false
        setRecordingUnavailableReason(
          insecure
            ? translateRef.current("cases_new.err_mic_secure")
            : typeof navigator !== "undefined" && !navigator.mediaDevices
              ? translateRef.current("cases_new.err_mic_unavailable")
              : translateRef.current("cases_new.err_mic_unsupported"),
        )
        return
      }
      if (!voice.pickBackendCompatibleRecordingMimeType()) {
        setRecordingUnavailableReason(translateRef.current("cases_new.err_analyze_format"))
        return
      }
      setRecordingUnavailableReason(null)
    })()
    return () => {
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current)
        audioUrlRef.current = null
      }
      recorderRef.current?.cancel()
      recorderRef.current = null
    }
  }, [])

  const clearAppliedAi = () => {
    setAiSource(null)
    form.setValue("aiAssisted", false, { shouldValidate: true })
    form.setValue("aiSource", undefined, { shouldValidate: true })
    form.setValue("source", "manual", { shouldValidate: true })
  }

  const analyze = useMutation({
    mutationFn: async (input: CaseIntakeInput) => {
      if (analyzeAbortRef.current) analyzeAbortRef.current.abort()
      const controller = new AbortController()
      analyzeAbortRef.current = controller
      return aiApi.caseIntake(input, { timeoutMs: 30000, signal: controller.signal })
    },
    onMutate: () => {
      clearAppliedAi()
      // A new attempt invalidates any previous draft: never leave a stale
      // AI preview applicable after a failed re-analyze.
      setAiResult(null)
      setVoiceError(null)
    },
    onSuccess: (data, variables) => {
      if (variables.audioBase64 && data.provider === "fallback") {
        setVoiceStatus("error")
        setAiResult(null)
        setVoiceError(t("cases_new.audio_fallback_unavailable"))
        return
      }
      setAiResult(data)
      setLastIntakeMode(variables.audioBase64 ? "voice" : "text")
      if (variables.audioBase64) {
        setVoiceStatus("ready")
        setVoiceError(null)
      }
    },
    onError: (error, variables) => {
      if (variables.audioBase64) {
        setVoiceStatus("error")
        setVoiceError(audioAnalyzeErrorMessage(error, t))
      }
    },
    onSettled: () => {
      analyzeAbortRef.current = null
    },
  })
  const analyzeRef = useRef(analyze)
  useEffect(() => {
    analyzeRef.current = analyze
  }, [analyze])

  const applyAiResult = () => {
    if (!aiResult) return
    const nextCategory = (CASE_CATEGORIES as readonly string[]).includes(aiResult.category)
      ? (aiResult.category as CaseValues["category"])
      : "other"
    const nextUrgency = (CASE_URGENCIES as readonly string[]).includes(aiResult.urgency)
      ? (aiResult.urgency as CaseValues["urgency"])
      : "medium"
    form.setValue("summary", aiResult.englishSummary, { shouldValidate: true })
    form.setValue("description", aiResult.originalText ?? "", { shouldValidate: true })
    form.setValue("category", nextCategory, { shouldValidate: true })
    form.setValue("urgency", nextUrgency, { shouldValidate: true })
    form.setValue("nextContact", aiResult.nextContact ?? "", { shouldValidate: true })
    form.setValue("aiAssisted", true)
    form.setValue("aiSource", aiResult.provider)
    form.setValue("source", lastIntakeMode === "voice" ? "voice" : "manual")
    setAiSource(aiResult.provider)
  }

  const analyzeError =
    analyze.error instanceof ApiError
      ? analyze.error.message
      : analyze.error
        ? t("cases_new.err_intake_failed")
        : null


  const handleStartRecording = async () => {
    setVoiceError(null)
    const voice = await getVoiceMod()
    if (recordingUnavailableReason) {
      setVoiceStatus("error")
      setVoiceError(recordingUnavailableReason)
      return
    }
    if (!voice.canRecordAudio()) {
      const reason =
        typeof window !== "undefined" && window.isSecureContext === false
          ? t("cases_new.err_mic_secure")
          : t("cases_new.err_mic_unsupported")
      setRecordingUnavailableReason(reason)
      setVoiceStatus("error")
      setVoiceError(reason)
      return
    }
    if (!voice.pickBackendCompatibleRecordingMimeType()) {
      const reason = t("cases_new.err_analyze_format")
      setRecordingUnavailableReason(reason)
      setVoiceStatus("error")
      setVoiceError(reason)
      return
    }

    const recorder = voice.createVoiceRecorder({
      onFinished: (outcome) => {
        recorderRef.current = null
        analyzeRef.current.reset()
        if (!outcome.ok) {
          clearVoiceAudio()
          setVoiceStatus("error")
          setVoiceError(recordingErrorMessage(outcome.error, t, voice.VoiceCaptureError))
          return
        }

        const result = outcome.result
        const normalizedMime = normalizeMimeType(result.mimeType)
        if (!voice.isBackendAcceptedAudioMimeType(result.mimeType)) {
          clearVoiceAudio()
          setVoiceStatus("error")
          setVoiceError(
            t("cases_new.err_format_browser").replace("{format}", normalizedMime || t("cases_new.err_format_unknown")),
          )
          return
        }

        if (!isAudioBase64WithinLimit(result.base64, MAX_AUDIO_BASE64_CHARS)) {
          clearVoiceAudio()
          setVoiceStatus("error")
          setVoiceError(t("cases_new.err_recording_too_large_short"))
          return
        }

        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current)
        }
        const url = URL.createObjectURL(result.blob)
        audioUrlRef.current = url
        setVoiceAudio({
          base64: result.base64,
          mimeType: normalizedMime || result.mimeType,
          sizeBytes: result.sizeBytes,
          durationMs: result.durationMs,
          url,
        })
        setVoiceStatus("ready")
        setVoiceError(null)
      },
    })
    recorderRef.current = recorder
    try {
      await recorder.start()
      clearVoiceAudio()
      analyzeRef.current.reset()
      setVoiceStatus("recording")
      setVoiceError(null)
    } catch (error) {
      if (recorderRef.current === recorder) {
        recorderRef.current = null
      }
      // Start failed before recording began; keep any previous ready audio intact.
      setVoiceStatus(voiceAudio ? "ready" : "error")
      setVoiceError(recordingErrorMessage(error, t, voice.VoiceCaptureError))
    }
  }

  const handleStopRecording = async () => {
    const recorder = recorderRef.current
    if (!recorder) return
    try {
      await recorder.stop()
    } catch {
      // onFinished handles completion/errors; ignore duplicate/manual-stop races.
    }
  }

  const handleRemoveAudio = () => {
    if (recorderRef.current?.getState() === "recording") {
      recorderRef.current.cancel()
      recorderRef.current = null
    }
    clearVoiceAudio()
    analyzeRef.current.reset()
    setVoiceStatus("idle")
    setVoiceError(null)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  const handleUploadAudio = async (file: File | null) => {
    if (!file) return
    setVoiceError(null)
    analyzeRef.current.reset()
    clearVoiceAudio()
    setVoiceStatus("idle")
    const voice = await getVoiceMod()

    const extensionMime = mimeTypeFromName(file.name)
    const normalizedFileMime = normalizeMimeType(file.type)
    const mimeType = ACCEPTED_UPLOAD_MIME_TYPES.has(normalizedFileMime)
      ? normalizedFileMime
      : extensionMime

    const hasAcceptedExtension = ACCEPTED_UPLOAD_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))
    if (!mimeType || (!ACCEPTED_UPLOAD_MIME_TYPES.has(normalizedFileMime) && !hasAcceptedExtension)) {
      clearVoiceAudio()
      setVoiceStatus("error")
      setVoiceError(t("cases_new.err_upload_unsupported"))
      if (fileInputRef.current) fileInputRef.current.value = ""
      return
    }

    if (!voice.isBackendAcceptedAudioMimeType(mimeType)) {
      clearVoiceAudio()
      setVoiceStatus("error")
      setVoiceError(t("cases_new.err_upload_unsupported"))
      if (fileInputRef.current) fileInputRef.current.value = ""
      return
    }

    try {
      const base64 = await voice.blobToBase64(file)
      if (!isAudioBase64WithinLimit(base64, MAX_AUDIO_BASE64_CHARS)) {
        clearVoiceAudio()
        setVoiceStatus("error")
        setVoiceError(t("cases_new.err_upload_too_large"))
        if (fileInputRef.current) fileInputRef.current.value = ""
        return
      }

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current)
      }
      const url = URL.createObjectURL(file)
      audioUrlRef.current = url
      setVoiceAudio({
        base64,
        mimeType,
        sizeBytes: file.size,
        name: file.name,
        url,
      })
      setVoiceStatus("ready")
      setVoiceError(null)
    } catch {
      clearVoiceAudio()
      setVoiceStatus("error")
      setVoiceError(t("cases_new.err_upload_read_failed"))
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleAnalyzeAudio = () => {
    if (!voiceAudio) return
    if (!isAudioBase64WithinLimit(voiceAudio.base64, MAX_AUDIO_BASE64_CHARS)) {
      setVoiceStatus("error")
      setVoiceError(t("cases_new.err_audio_too_large_analyze"))
      return
    }
    setVoiceError(null)
    setVoiceStatus("analyzing")
    setLastIntakeMode("voice")
    analyze.mutate({ audioBase64: voiceAudio.base64, audioMimeType: voiceAudio.mimeType })
  }

  const handleCancelAnalyze = () => {
    analyzeAbortRef.current?.abort()
    analyzeAbortRef.current = null
    if (voiceStatus === "analyzing") setVoiceStatus(voiceAudio ? "ready" : "idle")
  }

  const handleUseLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError(t("cases_new.err_geo_unavailable"))
      return
    }
    setGeoError(null)
    setGeoLoading(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        form.setValue("latitude", Number(pos.coords.latitude.toFixed(6)), { shouldValidate: true })
        form.setValue("longitude", Number(pos.coords.longitude.toFixed(6)), { shouldValidate: true })
        if (!form.getValues("locationName")?.trim()) {
          form.setValue("locationName", t("cases_new.geo_default_name"), { shouldValidate: true })
        }
        setGeoLoading(false)
      },
      (err) => {
        setGeoError(err.code === err.PERMISSION_DENIED ? t("cases_new.err_geo_denied") : t("cases_new.err_geo_failed"))
        setGeoLoading(false)
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  const voiceAnalyzeError = analyze.error && analyze.variables?.audioBase64 ? audioAnalyzeErrorMessage(analyze.error, t) : null

  const create = useMutation({
    mutationFn: async (values: CaseValues) => {
      const payload = {
        ...values,
        clientId: clientId,
        ...(aiSource ? { aiAssisted: true, aiSource } : {}),
      }
      const ownerId = user?.id ?? ""
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueCase(payload, ownerId)
        return { queued: true as const }
      }
      try {
        return await casesApi.create(payload)
      } catch (error) {
        const networkFailure =
          error instanceof ApiError &&
          (error.status === 0 || error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
        if (networkFailure) {
          await enqueueCase(payload, ownerId)
          return { queued: true as const }
        }
        throw error
      }
    },
    onSuccess: async (data) => {
      void queryClient.invalidateQueries({ queryKey: ["cases"] })
      try {
        window.localStorage.removeItem("campbridge.draft.case-new.v1")
      } catch {
        // ignore storage failures
      }
      if ("queued" in data) {
        setQueued(true)
        setCreatedCaseId(null)
        setAttachmentUploadError(null)
        setQueuedMessage(
          pendingAttachments.length > 0
            ? t("cases_new.queued_offline_attachments")
            : t("cases_new.queued_offline"),
        )
        window.setTimeout(() => router.replace("/cases"), 2200)
        return
      }

      const caseId = data.case.id
      setCreatedCaseId(caseId)
      if (pendingAttachments.length === 0) {
        router.replace(`/cases/${caseId}`)
        return
      }

      setAttachmentUploading(true)
      setAttachmentUploadError(null)
      // Upload one file at a time and drop each success from the pending
      // list immediately, so a retry after a partial failure re-uploads
      // only the files that never landed (no duplicates).
      let remaining = [...pendingAttachments]
      try {
        for (const file of [...pendingAttachments]) {
          await casesApi.uploadAttachments(caseId, [file])
          remaining = remaining.filter((f) => f !== file)
          setPendingAttachments([...remaining])
        }
        router.replace(`/cases/${caseId}`)
      } catch (error) {
        setPendingAttachments([...remaining])
        const message = apiErrorText(error, t, t("cases_new.upload_failed_generic"))
        setAttachmentUploadError(
          `${t("cases_new.upload_failed_prefix")} ${message} ${t("cases_new.upload_failed_suffix")}`,
        )
      } finally {
        setAttachmentUploading(false)
      }
    },
  })

  const caseFieldErrors = form.formState.errors
  const caseErrorItems: Array<{ id: string; message: string }> = []
  if (caseFieldErrors.summary) caseErrorItems.push({ id: "summary", message: String(caseFieldErrors.summary.message ?? "Summary is required") })
  if (caseFieldErrors.description) caseErrorItems.push({ id: "description", message: String(caseFieldErrors.description.message ?? "Invalid value") })
  if (caseFieldErrors.category) caseErrorItems.push({ id: "category", message: String(caseFieldErrors.category.message ?? "Invalid value") })
  if (caseFieldErrors.urgency) caseErrorItems.push({ id: "urgency", message: String(caseFieldErrors.urgency.message ?? "Invalid value") })
  if (caseFieldErrors.locationName) caseErrorItems.push({ id: "locationName", message: String(caseFieldErrors.locationName.message ?? "Invalid value") })
  if (caseFieldErrors.nextContact) caseErrorItems.push({ id: "nextContact", message: String(caseFieldErrors.nextContact.message ?? "Invalid value") })
  if (caseFieldErrors.nextContactAt) caseErrorItems.push({ id: "nextContactAt", message: String(caseFieldErrors.nextContactAt.message ?? "Invalid value") })
  if (caseFieldErrors.contactChannel) caseErrorItems.push({ id: "contactChannel", message: String(caseFieldErrors.contactChannel.message ?? "Invalid value") })
  if (caseFieldErrors.contactValue) caseErrorItems.push({ id: "contactValue", message: String(caseFieldErrors.contactValue.message ?? "Invalid value") })
  if (caseFieldErrors.latitude) caseErrorItems.push({ id: "latitude", message: String(caseFieldErrors.latitude.message ?? "Invalid latitude") })
  if (caseFieldErrors.longitude) caseErrorItems.push({ id: "longitude", message: String(caseFieldErrors.longitude.message ?? "Invalid longitude") })

  const errorMessage = create.error ? apiErrorText(create.error, t, t("cases_new.save_case_error")) : null

  const handleSubmit = async (values: CaseValues) => {
    if (!duplicateConfirmed) {
      try {
        const res = await casesApi.possibleDuplicates({
          summary: values.summary,
          contactValue: values.contactValue || undefined,
          latitude: typeof values.latitude === "number" ? values.latitude : undefined,
          longitude: typeof values.longitude === "number" ? values.longitude : undefined,
        })
        if (res.items.length > 0) {
          setDuplicateWarning(res.items.map((i) => ({ id: i.id, summary: i.summary, status: i.status, createdAt: i.createdAt })))
          return
        }
      } catch {
        // Duplicate check is advisory; do not block case creation on check failure.
      }
    }
    setDuplicateWarning([])
    create.mutate(values)
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 mb-2"
          render={<Link href="/cases" />}
          onClick={(e) => {
            if (isDirty && !window.confirm(t("cases_new.unsaved_confirm"))) {
              e.preventDefault()
            }
          }}
        >
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("cases_new.back_to_cases")}
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">{t("cases_new.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("cases_new.subtitle")}
        </p>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkle className="size-4 text-primary" aria-hidden />
            {t("cases_new.ai_intake")}
          </CardTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={aiIntakeOpen}
            aria-controls="cases-new-ai-intake"
            onClick={() => setAiIntakeOpen((v) => !v)}
          >
            {aiIntakeOpen ? t("cases_new.ai_toggle_hide") : t("cases_new.ai_toggle_show")}
          </Button>
        </CardHeader>
        {aiIntakeOpen ? (
        <CardContent id="cases-new-ai-intake" className="space-y-4">
          <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground">
            <p><span className="font-medium text-foreground">{t("cases_new.audio_only_lead")}</span> {t("cases_new.audio_only_rest")}</p>
            <p>
              {t("cases_new.supported_formats")}
              {recordingSupported === false && recordingUnavailableReason ? ` ${recordingUnavailableReason}` : ""}
            </p>
            {aiConfigured === false ? (
              <p className="text-amber-700 dark:text-amber-300">{t("cases_new.ai_not_configured_note")}</p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="banglaText">{t("cases_new.bangla_note_label")}</Label>
            <Textarea
              id="banglaText"
              rows={3}
              placeholder={t("cases_new.bangla_note_placeholder")}
              value={banglaText}
              onChange={(event) => setBanglaText(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("cases_new.bangla_note_help")}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {SAMPLE_FIXTURES.map((sample) => (
              <Button
                key={sample.id}
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                disabled={analyze.isPending}
                onClick={() => {
                  setLastIntakeMode("text")
                  analyze.mutate({ sampleId: sample.id })
                }}
              >
                {t(SAMPLE_LABEL_KEYS[sample.id])}
              </Button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={analyze.isPending || banglaText.trim().length === 0}
              onClick={() => {
                setLastIntakeMode("text")
                analyze.mutate({ banglaText: banglaText.trim() })
              }}
            >
              {analyze.isPending && lastIntakeMode !== "voice" ? t("cases_new.analyzing") : t("cases_new.analyze")}
            </Button>
            {aiSource ? (
              <span className="text-xs text-muted-foreground">{t("cases_new.applied_ai")} ({aiSource})</span>
            ) : null}
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("cases_new.voice_note")}</p>
              <p className="text-xs text-muted-foreground">
                {t("cases_new.voice_note_desc")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {voiceStatus === "recording" ? (
                <Button type="button" variant="destructive" size="sm" onClick={() => void handleStopRecording()}>
                  <Stop data-icon="inline-start" aria-hidden />
                  {t("cases_new.stop_recording")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleStartRecording()}
                  disabled={
                    analyze.isPending ||
                    voiceStatus === "analyzing" ||
                    recordingSupported === null ||
                    Boolean(recordingUnavailableReason)
                  }
                >
                  <Microphone data-icon="inline-start" aria-hidden />
                  {voiceAudio ? t("cases_new.record_again") : t("cases_new.record")}
                </Button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".wav,.mp3,.webm,.ogg,.m4a,.mp4,audio/wav,audio/mpeg,audio/mp3,audio/webm,audio/ogg,audio/mp4,audio/m4a,audio/x-m4a,video/mp4"
                className="sr-only"
                aria-label={t("cases_new.upload_audio_aria")}
                onChange={(event) => void handleUploadAudio(event.target.files?.[0] ?? null)}
                disabled={analyze.isPending || voiceStatus === "recording" || voiceStatus === "analyzing"}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={analyze.isPending || voiceStatus === "recording" || voiceStatus === "analyzing"}
                onClick={() => fileInputRef.current?.click()}
              >
                {t("cases_new.upload_audio")}
              </Button>

              {voiceAudio ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-11"
                  onClick={handleRemoveAudio}
                  disabled={voiceStatus === "analyzing"}
                >
                  <Trash data-icon="inline-start" aria-hidden />
                  {t("cases_new.remove")}
                </Button>
              ) : null}
            </div>

            <p className="text-xs text-muted-foreground" role="status">
              {t("cases_new.status_label")}{" "}
              <span className="font-medium text-foreground">
                {voiceStatus === "idle" && t("cases_new.status_idle")}
                {voiceStatus === "recording" && t("cases_new.status_recording")}
                {voiceStatus === "ready" && t("cases_new.status_ready")}
                {voiceStatus === "analyzing" && t("cases_new.status_analyzing")}
                {voiceStatus === "error" && t("cases_new.status_error")}
              </span>
            </p>

            {recordingUnavailableReason ? (
              <Alert>
                <AlertDescription>{recordingUnavailableReason}</AlertDescription>
              </Alert>
            ) : null}

            {voiceAudio ? (
              <div className="rounded-md border bg-muted/30 p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{voiceAudio.name ?? t("cases_new.voice_recording_default")}</span>
                  <span>{voiceAudio.mimeType}</span>
                  <span>{formatBytes(voiceAudio.sizeBytes, locale)}</span>
                  {typeof voiceAudio.durationMs === "number" ? <span>{formatDuration(voiceAudio.durationMs)}</span> : null}
                </div>
                <audio controls preload="metadata" src={voiceAudio.url} className="w-full">
                  {t("cases_new.audio_unsupported_browser")}
                </audio>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={handleAnalyzeAudio}
                disabled={!voiceAudio || analyze.isPending || voiceStatus === "recording"}
              >
                {analyze.isPending && lastIntakeMode === "voice" ? t("cases_new.status_analyzing") : t("cases_new.analyze_audio")}
              </Button>
              {analyze.isPending && lastIntakeMode === "voice" ? (
                <Button type="button" size="sm" variant="outline" onClick={handleCancelAnalyze}>
                  {t("action.cancel")}
                </Button>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {t("cases_new.audio_limit_note")}
              </span>
            </div>

            {voiceError ? (
              <Alert variant="destructive">
                <AlertDescription>{voiceError}</AlertDescription>
              </Alert>
            ) : null}

            {voiceAnalyzeError ? (
              <Alert variant="destructive">
                <AlertDescription>{voiceAnalyzeError}</AlertDescription>
              </Alert>
            ) : null}

          {voiceError && /unavailable|fallback|could not be analyzed|reliable/i.test(voiceError) ? (
            <Alert>
              <AlertDescription>
                {t("cases_new.continue_without_ai")}
              </AlertDescription>
            </Alert>
          ) : null}
          </div>

          {analyzeError && !voiceAnalyzeError ? (
            <Alert variant="destructive">
              <AlertDescription>{analyzeError}</AlertDescription>
            </Alert>
          ) : null}

          {aiResult ? (
            <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{t("cases_new.ai_draft_preview")}</p>
                <span className="text-xs text-muted-foreground">{t("cases_new.provider")}: {aiResult.provider}</span>
              </div>
              {aiResult.provider === "fallback" ? (
                <p className="text-xs text-amber-700 dark:text-amber-300">{t("cases_new.fallback_note")}</p>
              ) : null}
              <dl className="grid gap-2 text-xs sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <dt className="font-medium text-muted-foreground">{t("cases_new.transcript_label")}</dt>
                  <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] rounded bg-background/70 p-2 text-foreground">{aiResult.originalText || "—"}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="font-medium text-muted-foreground">{t("cases_new.english_summary_label")}</dt>
                  <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] rounded bg-background/70 p-2 text-foreground">{aiResult.englishSummary}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">{t("cases_new.suggested_category")}</dt>
                  <dd className="mt-1 [overflow-wrap:anywhere] text-foreground">{t(`category.${(CATEGORY_KEYS as readonly string[]).includes(aiResult.category) ? (aiResult.category as (typeof CATEGORY_KEYS)[number]) : "other"}`)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">{t("cases_new.suggested_urgency")}</dt>
                  <dd className="mt-1 [overflow-wrap:anywhere] text-foreground">{t(`urgency.${(URGENCY_KEYS as readonly string[]).includes(aiResult.urgency) ? (aiResult.urgency as (typeof URGENCY_KEYS)[number]) : "medium"}`)}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="font-medium text-muted-foreground">{t("cases_new.suggested_next_contact")}</dt>
                  <dd className="mt-1 [overflow-wrap:anywhere] text-foreground">{aiResult.nextContact || "—"}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={applyAiResult}>
                  {t("cases_new.apply_draft")}
                </Button>
                <p className="text-xs text-muted-foreground">{t("cases_new.edit_before_saving")}</p>
              </div>
            </div>
          ) : null}
        </CardContent>
        ) : null}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("cases_new.request_details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit(
              (values) => {
                setSubmitAttempt((n) => n + 1)
                void handleSubmit(values)
              },
              () => {
                setSubmitAttempt((n) => n + 1)
              },
            )}
            noValidate
          >
            <ErrorSummary
              title={t("form.error_summary_title")}
              errors={caseErrorItems}
              focusKey={submitAttempt}
            />
            <div className="space-y-1.5">
              <Label htmlFor="summary">{t("cases_new.summary_label")} <span aria-hidden="true" className="text-destructive">*</span></Label>
              <Input
                id="summary"
                placeholder={t("cases_new.summary_placeholder")}
                aria-required="true"
                aria-invalid={Boolean(form.formState.errors.summary)}
                aria-describedby={form.formState.errors.summary ? "summary-error" : undefined}
                {...form.register("summary")}
              />
              {form.formState.errors.summary ? (
                <p id="summary-error" className="text-xs text-destructive">{form.formState.errors.summary.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="description">{t("cases_new.description_label")}</Label>
              <Textarea
                id="description"
                rows={4}
                placeholder={t("cases_new.description_placeholder")}
                {...form.register("description")}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="category">{t("cases_new.category_label")} <span aria-hidden="true" className="text-destructive">*</span></Label>
                <Select
                  value={category}
                  onValueChange={(value) => { if (value) form.setValue("category", value as CaseValues["category"], { shouldValidate: true }) }}
                >
                  <SelectTrigger id="category" className="w-full" aria-required="true">
                    <SelectValue>
                      {({ shelter: t("category.shelter"), protection: t("category.protection"), food: t("category.food"), wash: t("category.wash"), health: t("category.health"), other: t("category.other") } as Record<string, string>)[category ?? ""] ?? category}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="shelter">{t("category.shelter")}</SelectItem>
                    <SelectItem value="protection">{t("category.protection")}</SelectItem>
                    <SelectItem value="food">{t("category.food")}</SelectItem>
                    <SelectItem value="wash">{t("category.wash")}</SelectItem>
                    <SelectItem value="health">{t("category.health")}</SelectItem>
                    <SelectItem value="other">{t("category.other")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="urgency">{t("cases_new.urgency_label")} <span aria-hidden="true" className="text-destructive">*</span></Label>
                <Select
                  value={urgency}
                  onValueChange={(value) => { if (value) form.setValue("urgency", value as CaseValues["urgency"], { shouldValidate: true }) }}
                >
                  <SelectTrigger id="urgency" className="w-full" aria-required="true">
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
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="locationName">{t("cases_new.location_label")}</Label>
                <Input id="locationName" placeholder={t("cases_new.location_placeholder")} {...form.register("locationName")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nextContact">{t("cases_new.next_contact_label")}</Label>
                <Input id="nextContact" placeholder={t("cases_new.next_contact_placeholder")} {...form.register("nextContact")} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nextContactAt">{t("cases_new.next_contact_due")}</Label>
                <Input
                  id="nextContactAt"
                  type="datetime-local"
                  onChange={(event) => {
                    const value = event.target.value
                    if (!value) {
                      form.setValue("nextContactAt", undefined, { shouldValidate: true })
                      return
                    }
                    const date = new Date(value)
                    if (!Number.isNaN(date.getTime())) {
                      form.setValue("nextContactAt", date.toISOString(), { shouldValidate: true })
                    }
                  }}
                />
                <p className="text-xs text-muted-foreground">{t("cases_new.next_contact_due_help")}</p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="contactChannel">{t("cases_new.contact_channel_label")}</Label>
                <Select
                  value={contactChannel}
                  onValueChange={(value) => value && form.setValue("contactChannel", value as CaseValues["contactChannel"], { shouldValidate: true })}
                >
                  <SelectTrigger id="contactChannel" className="w-full">
                    <SelectValue placeholder={t("cases_new.contact_none")}>
                      {({ none: t("cases_new.contact_none"), phone: t("cases_new.contact_phone"), whatsapp: t("cases_new.contact_whatsapp"), other: t("cases_new.contact_other") } as Record<string, string>)[contactChannel] ?? contactChannel}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("cases_new.contact_none")}</SelectItem>
                    <SelectItem value="phone">{t("cases_new.contact_phone")}</SelectItem>
                    <SelectItem value="whatsapp">{t("cases_new.contact_whatsapp")}</SelectItem>
                    <SelectItem value="other">{t("cases_new.contact_other")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contactValue">{t("cases_new.contact_value_label")}</Label>
                <Input
                  id="contactValue"
                  inputMode={contactChannel === "phone" || contactChannel === "whatsapp" ? "tel" : "text"}
                  placeholder={t("cases_new.contact_value_placeholder")}
                  {...form.register("contactValue")}
                />
              </div>
            </div>
            <label htmlFor="contactConsent" className="flex items-start gap-2 text-sm">
              <input
                id="contactConsent"
                type="checkbox"
                className="mt-1"
                checked={Boolean(contactConsent)}
                onChange={(e) => form.setValue("contactConsent", e.target.checked, { shouldValidate: true })}
              />
              <span>
                {t("cases_new.consent_text")} <span className="text-muted-foreground">{t("cases_new.consent_hint")}</span>
              </span>
            </label>

            <div className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Label htmlFor="case-attachments">{t("cases_new.attachments_label")}</Label>
                  <p className="text-xs text-muted-foreground">{t("cases_new.attachments_help")}</p>
                </div>
                <input
                  id="case-attachments"
                  ref={attachmentInputRef}
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) => addPendingAttachments(event.target.files)}
                  disabled={create.isPending || attachmentUploading}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => attachmentInputRef.current?.click()}
                  disabled={create.isPending || attachmentUploading}
                >
                  <Paperclip data-icon="inline-start" aria-hidden />
                  {t("cases_new.select_files")}
                </Button>
              </div>

              {pendingAttachments.length > 0 ? (
                <ul className="space-y-2">
                  {pendingAttachments.map((file, index) => (
                    <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="flex items-center justify-between gap-2 rounded border bg-muted/20 px-2 py-1.5 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium" title={file.name}>{file.name}</p>
                        <p className="text-xs text-muted-foreground">{formatBytes(file.size, locale)}</p>
                      </div>
                      <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => removePendingAttachment(index)} disabled={create.isPending || attachmentUploading}>
                        {t("cases_new.remove")}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">{t("cases_new.no_files")}</p>
              )}

              {queued && pendingAttachments.length > 0 ? (
                <p className="text-xs text-amber-700 dark:text-amber-300">{t("cases_new.queued_attachments_note")}</p>
              ) : null}

              {attachmentError ? (
                <Alert variant="destructive"><AlertDescription>{attachmentError}</AlertDescription></Alert>
              ) : null}

              {attachmentUploadError ? (
                <Alert variant="destructive">
                  <AlertDescription className="space-y-2">
                    <p>{attachmentUploadError}</p>
                    {createdCaseId ? (
                      <Link className="underline" href={`/cases/${createdCaseId}`}>{t("cases_new.open_created_case")}</Link>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>

            <fieldset className="space-y-1.5" aria-labelledby="coordinates-label">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span id="coordinates-label" className="text-sm font-medium leading-none">{t("cases_new.coordinates_label")}</span>
                <div className="flex items-center gap-1">
                  <Button type="button" variant="outline" size="xs" className="min-h-11" onClick={() => { setCoordinatesOpen(true); handleUseLocation() }} disabled={geoLoading}>
                    <Crosshair data-icon="inline-start" aria-hidden />
                    {geoLoading ? t("cases_new.locating") : t("cases_new.use_gps")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="min-h-11"
                    aria-expanded={coordinatesOpen}
                    onClick={() =>
                      setCoordinatesOpen((open) => {
                        const next = !open
                        if (!next) {
                          form.setValue("latitude", undefined, { shouldValidate: true })
                          form.setValue("longitude", undefined, { shouldValidate: true })
                        }
                        return next
                      })
                    }
                  >
                    {coordinatesOpen ? t("cases_new.hide") : t("cases_new.add")}
                  </Button>
                </div>
              </div>
              {geoError ? <p className="text-xs text-destructive" role="alert">{geoError}</p> : null}
              {coordinatesOpen ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    id="latitude"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    placeholder={t("cases_new.latitude")}
                    aria-label={t("cases_new.latitude")}
                    {...form.register("latitude", { setValueAs: (v) => (v === "" ? undefined : Number(v)) })}
                  />
                  <Input
                    id="longitude"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    placeholder={t("cases_new.longitude")}
                    aria-label={t("cases_new.longitude")}
                    {...form.register("longitude", { setValueAs: (v) => (v === "" ? undefined : Number(v)) })}
                  />
                </div>
              ) : null}
            </fieldset>

            {duplicateWarning.length > 0 ? (
              <Alert variant="destructive">
                <AlertDescription className="space-y-2">
                  <p className="font-medium">{t("cases_new.duplicate_title")}</p>
                  <ul className="list-disc pl-4 text-xs">
                    {duplicateWarning.map((d) => (
                      <li key={d.id}>{d.summary} <span className="text-muted-foreground">({d.status})</span></li>
                    ))}
                  </ul>
                  <div className="flex gap-2 pt-1">
                    <Button type="button" size="sm" variant="outline" onClick={() => { setDuplicateConfirmed(true); setDuplicateWarning([]); void form.handleSubmit((v) => create.mutate(v))() }}>{t("cases_new.save_anyway")}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setDuplicateWarning([])}>{t("action.cancel")}</Button>
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}

            {queued ? (
              <Alert>
                <AlertDescription>{queuedMessage ?? t("cases_new.queued_default")}</AlertDescription>
              </Alert>
            ) : null}

            {errorMessage ? (
              <Alert variant="destructive">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-xs text-muted-foreground">
                {t("cases_new.draft_id_note")}
              </p>
              <Button type="submit" className="min-h-11" disabled={create.isPending || attachmentUploading}>
                <PaperPlaneTilt data-icon="inline-start" aria-hidden />
                {create.isPending ? t("cases_new.saving") : attachmentUploading ? t("cases_new.uploading_attachments") : t("cases_new.save_case")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
