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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ApiError, aiApi, casesApi, healthApi, type CaseIntakeInput, type CaseIntakeResponse } from "@/lib/api"
import { enqueueCase, newId } from "@/lib/offline"
import { useAuth } from "@/lib/auth"
import {
  MAX_AUDIO_BASE64_CHARS,
  VoiceCaptureError,
  blobToBase64,
  canRecordAudio,
  createVoiceRecorder,
  isAudioBase64WithinLimit,
  isBackendAcceptedAudioMimeType,
  pickBackendCompatibleRecordingMimeType,
  type VoiceRecorder,
} from "@/lib/voice"

type CaseValues = z.infer<typeof createCaseSchema>

const SAMPLE_FIXTURES = [
  { id: "sample-1", label: "Shelter roof collapsed (sample)" },
  { id: "sample-2", label: "Mother's fever, no medicine (sample)" },
  { id: "sample-3", label: "Ration not received (sample)" },
] as const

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

function recordingErrorMessage(error: unknown): string {
  if (error instanceof VoiceCaptureError) {
    switch (error.code) {
      case "PERMISSION_DENIED":
        return "Microphone permission was denied. Allow microphone access in your browser settings, or upload a supported audio file (WAV/MP3/WebM/OGG/M4A), or type the Bangla note manually."
      case "UNSUPPORTED":
        return "This browser/device cannot record audio here. Upload a supported audio file (WAV/MP3/WebM/OGG/M4A), or type the Bangla note manually."
      case "TOO_LONG":
        return `${error.message} You can upload a shorter supported audio file or type the note manually.`
      case "TOO_LARGE":
        return "Recording is too large to analyze. Record a shorter clip, upload a smaller supported audio file (WAV/MP3/WebM/OGG/M4A), or type the note manually."
      case "NO_AUDIO":
        return "No audio was captured. Try recording again, upload a supported audio file (WAV/MP3/WebM/OGG/M4A), or type the note manually."
      case "ALREADY_RECORDING":
        return "A recording is already in progress. Stop the current recording first."
      case "NOT_RECORDING":
        return "No active recording to stop."
      case "RECORDING_FAILED":
        return `${error.message || "Recording failed."} Upload a supported audio file (WAV/MP3/WebM/OGG/M4A) or type the note manually.`
    }
  }
  return "Recording failed. Upload a supported audio file (WAV/MP3/WebM/OGG/M4A) or type the note manually."
}

function audioAnalyzeErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "TIMEOUT" || error.status === 408) {
      return "Audio analysis timed out. Try a shorter supported clip, upload a smaller audio file, or type the Bangla note manually."
    }
    if (error.code === "NETWORK_ERROR" || error.status === 0) {
      return "Network error while analyzing audio. Check your connection and try again, or type the Bangla note manually."
    }
    if (error.code === "RATE_LIMITED" || error.status === 429) {
      return "Too many AI requests right now. Wait a moment and try again, or type the Bangla note manually."
    }
    if (error.code === "AI_UNAVAILABLE" || error.message === "AUDIO_REQUIRES_AI") {
      return "AI audio analysis is unavailable because the AI endpoint is not configured. Type a Bangla text note or use a sample instead; you can still complete the form manually."
    }
    if (
      error.code === "AUDIO_FORMAT_UNSUPPORTED" ||
      error.message === "AUDIO_FORMAT_UNSUPPORTED" ||
      (error.code === "VALIDATION_ERROR" && /wav|mp3|audio/i.test(error.message))
    ) {
      return "This audio format is not supported for analysis. Upload a supported audio file (WAV, MP3, WebM, OGG, or M4A) or type the Bangla note manually."
    }
    return `${error.message || "Audio analysis failed."} You can still fill the form manually.`
  }
  return "Audio analysis failed. You can still fill the form manually or type a Bangla note for text analysis."
}

export default function NewCasePage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const [clientId] = useState(() => newId())
  const [coordinatesOpen, setCoordinatesOpen] = useState(false)
  const [queued, setQueued] = useState(false)
  const [queuedMessage, setQueuedMessage] = useState<string | null>(null)
  const [banglaText, setBanglaText] = useState("")
  const [aiResult, setAiResult] = useState<CaseIntakeResponse | null>(null)
  const [aiSource, setAiSource] = useState<string | null>(null)
  const [lastIntakeMode, setLastIntakeMode] = useState<IntakeMode | null>(null)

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

  useEffect(() => {
    void healthApi.get()
      .then((h) => setAiConfigured(h.ai === "configured"))
      .catch(() => setAiConfigured(null))
  }, [])

  useEffect(() => {
    queueMicrotask(() => {
      const supported = canRecordAudio()
      setRecordingSupported(supported)
      if (!supported) {
        const insecure = typeof window !== "undefined" && window.isSecureContext === false
        setRecordingUnavailableReason(
          insecure
            ? "Microphone recording requires a secure connection (HTTPS). Allow mic access on a secure page, upload a supported audio file (WAV/MP3/WebM/OGG/M4A), or type the Bangla note manually."
            : typeof navigator !== "undefined" && !navigator.mediaDevices
              ? "Microphone access is not available in this browser. Upload a supported audio file (WAV/MP3/WebM/OGG/M4A) or type the Bangla note manually."
              : "Audio recording is not supported in this browser. Upload a supported audio file (WAV/MP3/WebM/OGG/M4A) or type the Bangla note manually.",
        )
        return
      }
      if (!pickBackendCompatibleRecordingMimeType()) {
        setRecordingUnavailableReason(
          "This browser cannot record a supported audio format for analysis. Upload a supported audio file (WAV, MP3, WebM, OGG, or M4A) or type the Bangla note manually.",
        )
        return
      }
      setRecordingUnavailableReason(null)
    })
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
      setVoiceError(null)
    },
    onSuccess: (data, variables) => {
      if (variables.audioBase64 && data.provider === "fallback") {
        setVoiceStatus("error")
        setAiResult(null)
        setVoiceError(
          "AI audio analysis is unavailable or unreliable right now (fallback response). Your audio is still attached locally. Type a Bangla note or fill the form manually, or try a clearer supported audio clip.",
        )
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
        setVoiceError(audioAnalyzeErrorMessage(error))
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
        ? "AI intake failed. You can still fill the form manually."
        : null


  const handleStartRecording = async () => {
    setVoiceError(null)
    if (recordingUnavailableReason) {
      setVoiceStatus("error")
      setVoiceError(recordingUnavailableReason)
      return
    }
    if (!canRecordAudio()) {
      const reason =
        typeof window !== "undefined" && window.isSecureContext === false
          ? "Microphone recording requires a secure connection (HTTPS). Allow mic access on a secure page, upload a supported audio file (WAV/MP3/WebM/OGG/M4A), or type the Bangla note manually."
          : "Audio recording is not supported in this browser. Upload a supported audio file (WAV/MP3/WebM/OGG/M4A) or type the Bangla note manually."
      setRecordingUnavailableReason(reason)
      setVoiceStatus("error")
      setVoiceError(reason)
      return
    }
    if (!pickBackendCompatibleRecordingMimeType()) {
      const reason =
        "This browser cannot record a supported audio format for analysis. Upload a supported audio file (WAV, MP3, WebM, OGG, or M4A) or type the Bangla note manually."
      setRecordingUnavailableReason(reason)
      setVoiceStatus("error")
      setVoiceError(reason)
      return
    }

    const recorder = createVoiceRecorder({
      onFinished: (outcome) => {
        recorderRef.current = null
        analyzeRef.current.reset()
        if (!outcome.ok) {
          clearVoiceAudio()
          setVoiceStatus("error")
          setVoiceError(recordingErrorMessage(outcome.error))
          return
        }

        const result = outcome.result
        const normalizedMime = normalizeMimeType(result.mimeType)
        if (!isBackendAcceptedAudioMimeType(result.mimeType)) {
          clearVoiceAudio()
          setVoiceStatus("error")
          setVoiceError(
            `This browser recorded ${normalizedMime || "an unsupported format"}, but audio analysis does not support that format. Upload a supported audio file (WAV, MP3, WebM, OGG, or M4A).`,
          )
          return
        }

        if (!isAudioBase64WithinLimit(result.base64, MAX_AUDIO_BASE64_CHARS)) {
          clearVoiceAudio()
          setVoiceStatus("error")
          setVoiceError("Recording is too large to analyze. Record a shorter clip or upload a smaller WAV/MP3 file.")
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
      setVoiceError(recordingErrorMessage(error))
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

    const extensionMime = mimeTypeFromName(file.name)
    const normalizedFileMime = normalizeMimeType(file.type)
    const mimeType = ACCEPTED_UPLOAD_MIME_TYPES.has(normalizedFileMime)
      ? normalizedFileMime
      : extensionMime

    const hasAcceptedExtension = ACCEPTED_UPLOAD_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))
    if (!mimeType || (!ACCEPTED_UPLOAD_MIME_TYPES.has(normalizedFileMime) && !hasAcceptedExtension)) {
      clearVoiceAudio()
      setVoiceStatus("error")
      setVoiceError("Unsupported audio format. Upload a supported audio file (WAV, MP3, WebM, OGG, or M4A).")
      if (fileInputRef.current) fileInputRef.current.value = ""
      return
    }

    if (!isBackendAcceptedAudioMimeType(mimeType)) {
      clearVoiceAudio()
      setVoiceStatus("error")
      setVoiceError("Unsupported audio format. Upload a supported audio file (WAV, MP3, WebM, OGG, or M4A).")
      if (fileInputRef.current) fileInputRef.current.value = ""
      return
    }

    try {
      const base64 = await blobToBase64(file)
      if (!isAudioBase64WithinLimit(base64, MAX_AUDIO_BASE64_CHARS)) {
        clearVoiceAudio()
        setVoiceStatus("error")
        setVoiceError("Audio file is too large to analyze. Use a shorter supported audio file.")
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
      setVoiceError("Could not read the selected audio file. Try another supported audio file.")
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleAnalyzeAudio = () => {
    if (!voiceAudio) return
    if (!isAudioBase64WithinLimit(voiceAudio.base64, MAX_AUDIO_BASE64_CHARS)) {
      setVoiceStatus("error")
      setVoiceError("Audio is too large to analyze (max ~512KB payload). Record a shorter clip or upload a smaller file.")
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
      setGeoError("Geolocation is not available in this browser.")
      return
    }
    setGeoError(null)
    setGeoLoading(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        form.setValue("latitude", Number(pos.coords.latitude.toFixed(6)), { shouldValidate: true })
        form.setValue("longitude", Number(pos.coords.longitude.toFixed(6)), { shouldValidate: true })
        if (!form.getValues("locationName")?.trim()) {
          form.setValue("locationName", "Current device location", { shouldValidate: true })
        }
        setGeoLoading(false)
      },
      (err) => {
        setGeoError(err.code === err.PERMISSION_DENIED ? "Location permission was denied." : "Could not get current location.")
        setGeoLoading(false)
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  const voiceAnalyzeError = analyze.error && analyze.variables?.audioBase64 ? audioAnalyzeErrorMessage(analyze.error) : null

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
      if ("queued" in data) {
        setQueued(true)
        setCreatedCaseId(null)
        setAttachmentUploadError(null)
        setQueuedMessage(
          pendingAttachments.length > 0
            ? "Case queued offline. Attach files after it syncs from the case page."
            : "Queued — will sync when online",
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
      try {
        await casesApi.uploadAttachments(caseId, pendingAttachments)
        setPendingAttachments([])
        router.replace(`/cases/${caseId}`)
      } catch (error) {
        const message =
          error instanceof ApiError
            ? error.message
            : "Some attachments could not be uploaded."
        setAttachmentUploadError(
          `Case was created, but attachment upload failed: ${message} Open the created case to retry uploading the files.`,
        )
      } finally {
        setAttachmentUploading(false)
      }
    },
  })

  const errorMessage =
    create.error instanceof ApiError ? create.error.message : create.error ? "Could not save the case." : null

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
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" render={<Link href="/cases" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          Back to cases
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">Log a new case</h1>
        <p className="text-sm text-muted-foreground">
          Record the request while it is fresh. AI intake can draft the form from a Bangla note — review it before saving.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkle className="size-4 text-primary" aria-hidden />
            AI intake
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground">
            <p><span className="font-medium text-foreground">Audio is for AI analysis only.</span> It is not stored as a case attachment.</p>
            <p>
              Supported audio formats: WAV, MP3, WebM, OGG, M4A/MP4. Recording support depends on your browser/device.
              {recordingSupported === false && recordingUnavailableReason ? ` ${recordingUnavailableReason}` : ""}
            </p>
            {aiConfigured === false ? (
              <p className="text-amber-700 dark:text-amber-300">AI endpoint is not configured. Audio analysis may be unavailable; you can still type a Bangla note or fill the form manually.</p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="banglaText">Bangla note</Label>
            <Textarea
              id="banglaText"
              rows={3}
              placeholder="এখানে বাংলায় লিখুন…"
              value={banglaText}
              onChange={(event) => setBanglaText(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Paste or type what the community member said. AI drafts the form — you review and edit before saving.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {SAMPLE_FIXTURES.map((sample) => (
              <Button
                key={sample.id}
                type="button"
                variant="outline"
                size="sm"
                disabled={analyze.isPending}
                onClick={() => {
                  setLastIntakeMode("text")
                  analyze.mutate({ sampleId: sample.id })
                }}
              >
                {sample.label}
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
              {analyze.isPending && lastIntakeMode !== "voice" ? "Analyzing…" : "Analyze"}
            </Button>
            {aiSource ? (
              <span className="text-xs text-muted-foreground">Applied — saved as AI-assisted ({aiSource})</span>
            ) : null}
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">Voice note</p>
              <p className="text-xs text-muted-foreground">
                Record or upload a voice note for AI intake. Supported formats: WAV, MP3. Audio is used for analysis only and is not saved.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {voiceStatus === "recording" ? (
                <Button type="button" variant="destructive" size="sm" onClick={() => void handleStopRecording()}>
                  <Stop data-icon="inline-start" aria-hidden />
                  Stop recording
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
                  {voiceAudio ? "Record again" : "Record"}
                </Button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".wav,.mp3,.webm,.ogg,.m4a,.mp4,audio/wav,audio/mpeg,audio/mp3,audio/webm,audio/ogg,audio/mp4,audio/m4a,audio/x-m4a,video/mp4"
                className="sr-only"
                aria-label="Upload audio file"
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
                Upload audio
              </Button>

              {voiceAudio ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleRemoveAudio}
                  disabled={voiceStatus === "analyzing"}
                >
                  <Trash data-icon="inline-start" aria-hidden />
                  Remove
                </Button>
              ) : null}
            </div>

            <p className="text-xs text-muted-foreground">
              Status:{" "}
              <span className="font-medium text-foreground">
                {voiceStatus === "idle" && "Idle"}
                {voiceStatus === "recording" && "Recording…"}
                {voiceStatus === "ready" && "Ready to analyze"}
                {voiceStatus === "analyzing" && "Analyzing audio…"}
                {voiceStatus === "error" && "Error"}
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
                  <span>{voiceAudio.name ?? "Voice recording"}</span>
                  <span>{voiceAudio.mimeType}</span>
                  <span>{formatBytes(voiceAudio.sizeBytes)}</span>
                  {typeof voiceAudio.durationMs === "number" ? <span>{formatDuration(voiceAudio.durationMs)}</span> : null}
                </div>
                <audio controls preload="metadata" src={voiceAudio.url} className="w-full">
                  Your browser does not support audio playback.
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
                {analyze.isPending && lastIntakeMode === "voice" ? "Analyzing audio…" : "Analyze audio"}
              </Button>
              {analyze.isPending && lastIntakeMode === "voice" ? (
                <Button type="button" size="sm" variant="outline" onClick={handleCancelAnalyze}>
                  Cancel
                </Button>
              ) : null}
              <span className="text-xs text-muted-foreground">
                Limit: short clip (~512KB max). Use text if audio is long.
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
                You can continue without AI audio analysis: type a Bangla note above, use a sample, or fill the case form manually below. The local audio snippet stays here until you remove it or leave this page.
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
                <p className="font-medium">AI draft preview (review before saving)</p>
                <span className="text-xs text-muted-foreground">Provider: {aiResult.provider}</span>
              </div>
              {aiResult.provider === "fallback" ? (
                <p className="text-xs text-amber-700 dark:text-amber-300">Fallback result: AI service was unavailable, so this draft may be less accurate. Edit the form before saving.</p>
              ) : null}
              <dl className="grid gap-2 text-xs sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <dt className="font-medium text-muted-foreground">Transcript / original text</dt>
                  <dd className="mt-1 whitespace-pre-wrap rounded bg-background/70 p-2 text-foreground">{aiResult.originalText || "—"}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="font-medium text-muted-foreground">English summary (draft)</dt>
                  <dd className="mt-1 whitespace-pre-wrap rounded bg-background/70 p-2 text-foreground">{aiResult.englishSummary}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Suggested category</dt>
                  <dd className="mt-1 text-foreground">{aiResult.category}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Suggested urgency</dt>
                  <dd className="mt-1 text-foreground">{aiResult.urgency}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="font-medium text-muted-foreground">Suggested next contact</dt>
                  <dd className="mt-1 text-foreground">{aiResult.nextContact || "—"}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={applyAiResult}>
                  Apply draft to form
                </Button>
                <p className="text-xs text-muted-foreground">You can still edit every field before saving.</p>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Request details</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit((values) => void handleSubmit(values))}
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="summary">Summary</Label>
              <Input
                id="summary"
                placeholder="Family needs urgent shelter repair"
                aria-invalid={Boolean(form.formState.errors.summary)}
                {...form.register("summary")}
              />
              {form.formState.errors.summary ? (
                <p className="text-xs text-destructive">{form.formState.errors.summary.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                rows={4}
                placeholder="What did the community member report?"
                {...form.register("description")}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="category">Category</Label>
                <Select
                  value={category}
                  onValueChange={(value) => form.setValue("category", value as CaseValues["category"], { shouldValidate: true })}
                >
                  <SelectTrigger id="category" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="shelter">Shelter</SelectItem>
                    <SelectItem value="protection">Protection</SelectItem>
                    <SelectItem value="food">Food</SelectItem>
                    <SelectItem value="wash">WASH</SelectItem>
                    <SelectItem value="health">Health</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="urgency">Urgency</Label>
                <Select
                  value={urgency}
                  onValueChange={(value) => form.setValue("urgency", value as CaseValues["urgency"], { shouldValidate: true })}
                >
                  <SelectTrigger id="urgency" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="locationName">Location</Label>
                <Input id="locationName" placeholder="Block C, near water point" {...form.register("locationName")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nextContact">Next contact</Label>
                <Input id="nextContact" placeholder="Shelter Focal Point" {...form.register("nextContact")} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nextContactAt">Next contact due (optional)</Label>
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
                <p className="text-xs text-muted-foreground">Set when a follow-up is due. Leave blank if not needed.</p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="contactChannel">Contact channel (optional)</Label>
                <Select
                  value={contactChannel}
                  onValueChange={(value) => value && form.setValue("contactChannel", value as CaseValues["contactChannel"], { shouldValidate: true })}
                >
                  <SelectTrigger id="contactChannel" className="w-full">
                    <SelectValue placeholder="No contact" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No contact</SelectItem>
                    <SelectItem value="phone">Phone</SelectItem>
                    <SelectItem value="whatsapp">WhatsApp</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contactValue">Contact number/value</Label>
                <Input id="contactValue" placeholder="Phone/WhatsApp (only if consent)" {...form.register("contactValue")} />
              </div>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={Boolean(contactConsent)}
                onChange={(e) => form.setValue("contactConsent", e.target.checked, { shouldValidate: true })}
              />
              <span>
                Person gave consent to be contacted. <span className="text-muted-foreground">(Do not store contact details without consent.)</span>
              </span>
            </label>

            <div className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Label htmlFor="case-attachments">Attachments (optional)</Label>
                  <p className="text-xs text-muted-foreground">Real files are uploaded after the case is saved. Audio intake above is separate and is not stored as an attachment.</p>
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
                  Select files
                </Button>
              </div>

              {pendingAttachments.length > 0 ? (
                <ul className="space-y-2">
                  {pendingAttachments.map((file, index) => (
                    <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="flex items-center justify-between gap-2 rounded border bg-muted/20 px-2 py-1.5 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{file.name}</p>
                        <p className="text-xs text-muted-foreground">{formatBytes(file.size)}</p>
                      </div>
                      <Button type="button" variant="ghost" size="sm" onClick={() => removePendingAttachment(index)} disabled={create.isPending || attachmentUploading}>
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No files selected.</p>
              )}

              {queued && pendingAttachments.length > 0 ? (
                <p className="text-xs text-amber-700 dark:text-amber-300">Case queued offline. Attach files after it syncs from the case page. The selected file names are kept here only for this page session.</p>
              ) : null}

              {attachmentError ? (
                <Alert variant="destructive"><AlertDescription>{attachmentError}</AlertDescription></Alert>
              ) : null}

              {attachmentUploadError ? (
                <Alert variant="destructive">
                  <AlertDescription className="space-y-2">
                    <p>{attachmentUploadError}</p>
                    {createdCaseId ? (
                      <Link className="underline" href={`/cases/${createdCaseId}`}>Open created case</Link>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>Exact coordinates (optional)</Label>
                <div className="flex items-center gap-1">
                  <Button type="button" variant="outline" size="xs" onClick={() => { setCoordinatesOpen(true); handleUseLocation() }} disabled={geoLoading}>
                    <Crosshair data-icon="inline-start" aria-hidden />
                    {geoLoading ? "Locating…" : "Use GPS"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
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
                    {coordinatesOpen ? "Hide" : "Add"}
                  </Button>
                </div>
              </div>
              {geoError ? <p className="text-xs text-destructive">{geoError}</p> : null}
              {coordinatesOpen ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    type="number"
                    step="any"
                    placeholder="Latitude"
                    aria-label="Latitude"
                    {...form.register("latitude", { setValueAs: (v) => (v === "" ? undefined : Number(v)) })}
                  />
                  <Input
                    type="number"
                    step="any"
                    placeholder="Longitude"
                    aria-label="Longitude"
                    {...form.register("longitude", { setValueAs: (v) => (v === "" ? undefined : Number(v)) })}
                  />
                </div>
              ) : null}
            </div>

            {duplicateWarning.length > 0 ? (
              <Alert variant="destructive">
                <AlertDescription className="space-y-2">
                  <p className="font-medium">Possible duplicate case(s) found. Review before saving:</p>
                  <ul className="list-disc pl-4 text-xs">
                    {duplicateWarning.map((d) => (
                      <li key={d.id}>{d.summary} <span className="text-muted-foreground">({d.status})</span></li>
                    ))}
                  </ul>
                  <div className="flex gap-2 pt-1">
                    <Button type="button" size="sm" variant="outline" onClick={() => { setDuplicateConfirmed(true); setDuplicateWarning([]); void form.handleSubmit((v) => create.mutate(v))() }}>Save anyway</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setDuplicateWarning([])}>Cancel</Button>
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}

            {queued ? (
              <Alert>
                <AlertDescription>{queuedMessage ?? "Queued — will sync when online"}</AlertDescription>
              </Alert>
            ) : null}

            {errorMessage ? (
              <Alert variant="destructive">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-xs text-muted-foreground">
                Draft ID keeps retries idempotent if the connection drops.
              </p>
              <Button type="submit" disabled={create.isPending || attachmentUploading}>
                <PaperPlaneTilt data-icon="inline-start" aria-hidden />
                {create.isPending ? "Saving…" : attachmentUploading ? "Uploading attachments…" : "Save case"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
