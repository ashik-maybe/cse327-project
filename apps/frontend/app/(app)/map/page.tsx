"use client"

import Link from "next/link"
import dynamic from "next/dynamic"
import { useEffect, useMemo, useRef, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { ArrowSquareOut, Copy, Crosshair, MapPin, NavigationArrow, SlidersHorizontal, WifiSlash, X } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import {
  appleMapsDirectionsUrl,
  categoryColor,
  categoryLabel,
  coordinateText,
  directionsUrl,
  distanceKm,
  formatDistanceKm,
  osmDirectionsUrl,
  SERVICE_CATEGORY_META,
} from "@/components/map/categories"
import { useAuth } from "@/lib/auth"
import { intlLocale, useI18n } from "@/lib/i18n"
import { servicePointsApi, type ServicePointRecord } from "@/lib/api"
import { cn } from "@/lib/utils"

function MapLoading() {
  const { t } = useI18n()
  return (
    <div className="flex h-full items-center justify-center">
      <LoadingState label={t("map.loading")} />
    </div>
  )
}

const ServiceMap = dynamic(() => import("@/components/map/service-map"), {
  ssr: false,
  loading: () => <MapLoading />,
})

const CATEGORY_FILTERS = [{ key: "all", label: "map.all_points" }, ...Object.entries(SERVICE_CATEGORY_META).map(([key, meta]) => ({ key, label: meta.label }))]
const CACHE_KEY = "campbridge.service-points.cache.v1"

type CachePayload = { savedAt: string; points: ServicePointRecord[] }

function readCache(category: string): CachePayload | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, CachePayload>
    return parsed[category] ?? null
  } catch {
    return null
  }
}

function writeCache(category: string, points: ServicePointRecord[]) {
  if (typeof window === "undefined") return
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    const parsed = (raw ? JSON.parse(raw) : {}) as Record<string, CachePayload>
    parsed[category] = { savedAt: new Date().toISOString(), points }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(parsed))
  } catch {
    // ignore cache write failures
  }
}

export default function MapPage() {
  const { user } = useAuth()
  const { locale, t } = useI18n()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [category, setCategory] = useState(() => searchParams.get("category") ?? "all")
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null)
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "")
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [geoLoading, setGeoLoading] = useState(false)
  const [sortNearMe, setSortNearMe] = useState(false)
  const [isOnline, setIsOnline] = useState(true)
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle")
  const isLead = user?.role === "team_lead"
  const lastUrlRef = useRef<string>("")

  useEffect(() => {
    const params = new URLSearchParams()
    if (category !== "all") params.set("category", category)
    if (search.trim()) params.set("search", search.trim())
    const next = params.toString()
    if (next === lastUrlRef.current) return
    const timer = window.setTimeout(() => {
      const current = searchParams.toString()
      if (next === current) {
        lastUrlRef.current = next
        return
      }
      lastUrlRef.current = next
      router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [category, search, pathname, router, searchParams])

  // Back/forward: adopt URL params into state on external navigation
  // (our own replaces update lastUrlRef first, so they skip).
  useEffect(() => {
    const current = searchParams.toString()
    if (current === lastUrlRef.current) return
    lastUrlRef.current = current
    const nextCategory = searchParams.get("category") ?? "all"
    setCategory(nextCategory === "all" || nextCategory in SERVICE_CATEGORY_META ? nextCategory : "all")
    setSearch(searchParams.get("search") ?? "")
  }, [searchParams])

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine)
    update()
    window.addEventListener("online", update)
    window.addEventListener("offline", update)
    return () => {
      window.removeEventListener("online", update)
      window.removeEventListener("offline", update)
    }
  }, [])

  const query = useQuery({
    queryKey: ["service-points", category],
    queryFn: () => servicePointsApi.list(category === "all" ? undefined : { category }),
    placeholderData: keepPreviousData,
  })

  useEffect(() => {
    if (query.data) writeCache(category, query.data)
  }, [query.data, category])

  const cached = useMemo(() => {
    // re-read when fetch outcome changes so saved/offline fallback is current
    void query.data
    void query.isError
    return readCache(category)
  }, [category, query.data, query.isError])

  const points = query.data ?? (query.isError ? cached?.points ?? null : null)
  const usingCache = !query.data && !!cached?.points && query.isError

  const distanceById = useMemo(() => {
    if (!userLocation || !points) return {} as Record<string, number>
    const out: Record<string, number> = {}
    for (const p of points) out[p.id] = distanceKm(userLocation, { latitude: p.latitude, longitude: p.longitude })
    return out
  }, [points, userLocation])

  const visiblePoints = useMemo(() => {
    if (!points) return null
    const q = search.trim().toLowerCase()
    let list = points.filter((p) => {
      if (!q) return true
      return [p.name, p.area ?? "", categoryLabel(p.category, locale), p.openingHours ?? "", p.contactNote ?? ""].some((v) =>
        v.toLowerCase().includes(q),
      )
    })
    if (sortNearMe && userLocation) {
      list = [...list].sort((a, b) => (distanceById[a.id] ?? Infinity) - (distanceById[b.id] ?? Infinity))
    }
    return list
  }, [points, search, sortNearMe, userLocation, distanceById, locale])

  const effectiveSelectedPointId =
    selectedPointId && visiblePoints?.some((point) => point.id === selectedPointId) ? selectedPointId : null
  const selectedPoint = visiblePoints?.find((point) => point.id === effectiveSelectedPointId) ?? null
  const savedAtLabel = cached?.savedAt
    ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(cached.savedAt))
    : null

  const selectPoint = (id: string | null) => {
    setSelectedPointId(id)
    setCopyState("idle")
  }

  const copyCoordinates = async (point: Pick<ServicePointRecord, "latitude" | "longitude">) => {
    const text = coordinateText(point)
    try {
      await navigator.clipboard.writeText(text)
      setCopyState("copied")
    } catch {
      try {
        const el = document.createElement("textarea")
        el.value = text
        el.setAttribute("readonly", "true")
        el.style.position = "absolute"
        el.style.left = "-9999px"
        document.body.appendChild(el)
        el.select()
        document.execCommand("copy")
        document.body.removeChild(el)
        setCopyState("copied")
      } catch {
        setCopyState("failed")
      }
    }
  }

  const requestLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError(t("map.geo_unavailable"))
      return
    }
    setGeoError(null)
    setGeoLoading(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({ latitude: pos.coords.latitude, longitude: pos.coords.longitude })
        setSortNearMe(true)
        setGeoLoading(false)
      },
      (err) => {
        setGeoError(err.code === err.PERMISSION_DENIED ? t("map.geo_denied") : t("map.geo_failed"))
        setGeoLoading(false)
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("map.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("map.subtitle")}</p>
        </div>
        {isLead ? (
          <Button variant="outline" size="sm" render={<Link href="/map/manage" />}>
            <SlidersHorizontal data-icon="inline-start" aria-hidden />
            {t("map.manage_points")}
          </Button>
        ) : null}
      </div>

      {!isOnline ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning dark:text-warning">
          <WifiSlash className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            {t("map.offline_banner")}
            {savedAtLabel ? ` ${t("map.last_saved").replace("{date}", savedAtLabel)}` : ""}
          </p>
        </div>
      ) : null}

      {usingCache ? (
        <div className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning dark:text-warning">
          {t("map.cached_banner").replace("{savedAt}", savedAtLabel ? ` (${t("map.last_saved").replace("{date}", savedAtLabel).replace(/\.$/, "")})` : "")}
          {!isOnline ? t("map.cached_tiles_note") : ""}
        </div>
      ) : null}

      {!usingCache && savedAtLabel ? (
        <p className="text-xs text-muted-foreground">{t("map.last_saved_inline").replace("{date}", savedAtLabel)}</p>
      ) : null}

      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("map.filter_aria")}>
          {CATEGORY_FILTERS.map((filter) => {
            const active = category === filter.key
            return (
              <Button
                key={filter.key}
                size="sm"
                className="min-h-11"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => {
                  setCategory(filter.key)
                }}
              >
                {filter.key !== "all" ? (
                  <span aria-hidden="true" className="inline-block size-2.5 rounded-full" style={{ backgroundColor: categoryColor(filter.key) }} />
                ) : null}
                {filter.key === "all" ? t("map.all_points") : categoryLabel(filter.key, locale)}
              </Button>
            )
          })}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <label htmlFor="map-search" className="sr-only">{t("map.search_aria")}</label>
          <Input
            id="map-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("map.search_placeholder")}
            className="w-full sm:max-w-xs"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={sortNearMe ? "default" : "outline"}
              size="sm"
              className="min-h-11"
              onClick={requestLocation}
              disabled={geoLoading}
            >
              <Crosshair data-icon="inline-start" aria-hidden />
              {geoLoading ? t("map.locating") : t("map.near_me")}
            </Button>
            {sortNearMe && userLocation ? (
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setSortNearMe(false)}>
                {t("map.clear_sort")}
              </Button>
            ) : null}
            {category !== "all" ? (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                onClick={() => {
                  setCategory("all")
                }}
              >
                <X data-icon="inline-start" aria-hidden />
                {t("map.clear_filter")}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span aria-live="polite">
            {typeof visiblePoints?.length === "number"
              ? t("map.results_count").replace("{count}", String(visiblePoints.length))
              : t("map.loading_results")}
          </span>
          {userLocation ? <span>{t("map.sorted_by_distance")}</span> : null}
          {geoError ? <span className="text-destructive">{geoError}</span> : null}
        </div>
      </div>

      {query.isError && !usingCache ? (
        <ErrorState
          title={t("map.load_error_title")}
          description={t("map.load_error_desc")}
          action={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      ) : null}

      <Card className="relative z-0 overflow-hidden p-0">
        <CardContent className="h-[320px] p-0 sm:h-[420px]">
          {query.isLoading && !points ? (
            <div className="flex h-full items-center justify-center" aria-busy="true">
              <LoadingState label={t("map.loading_points")} />
            </div>
          ) : null}
          {query.isError && !usingCache ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
              {t("map.map_unavailable")}
            </div>
          ) : null}
          {visiblePoints ? (
            <ServiceMap
              points={visiblePoints}
              selectedPointId={effectiveSelectedPointId}
              onSelect={(id) => selectPoint(id)}
              userLocation={userLocation}
              distanceById={distanceById}
            />
          ) : null}
        </CardContent>
      </Card>

      {selectedPoint ? (
        <Card className="border-primary/30">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("map.selected_point")}</p>
                <div className="flex items-center gap-2">
                  <MapPin className="size-4 shrink-0" style={{ color: categoryColor(selectedPoint.category) }} aria-hidden />
                  <h2 className="text-base font-semibold">{selectedPoint.name}</h2>
                </div>
                <p className="text-sm text-muted-foreground">{categoryLabel(selectedPoint.category, locale)}</p>
                {selectedPoint.area ? <p className="text-sm">{selectedPoint.area}</p> : null}
                {selectedPoint.openingHours ? <p className="text-sm text-muted-foreground">{selectedPoint.openingHours}</p> : null}
                <p className="text-xs text-muted-foreground">
                  {coordinateText(selectedPoint)}
                  {typeof distanceById[selectedPoint.id] === "number" ? ` · ${formatDistanceKm(distanceById[selectedPoint.id])} ${t("map.away")}` : ""}
                </p>
              </div>
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => selectPoint(null)}>
                <X data-icon="inline-start" aria-hidden />
                {t("map.close")}
              </Button>
            </div>

            <div className="space-y-2">
              <p className="flex items-center gap-2 text-sm font-medium">
                <NavigationArrow className="size-4" aria-hidden />
                {t("map.navigate")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="min-h-11"
                  render={<a href={directionsUrl(selectedPoint)} target="_blank" rel="noreferrer" />}
                >
                  {t("map.google_maps")}
                  <ArrowSquareOut data-icon="inline-end" aria-hidden />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  render={<a href={appleMapsDirectionsUrl(selectedPoint)} target="_blank" rel="noreferrer" />}
                >
                  {t("map.apple_maps")}
                  <ArrowSquareOut data-icon="inline-end" aria-hidden />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  render={<a href={osmDirectionsUrl(selectedPoint)} target="_blank" rel="noreferrer" />}
                >
                  {t("map.openstreetmap")}
                  <ArrowSquareOut data-icon="inline-end" aria-hidden />
                </Button>
                <Button variant="outline" size="sm" className="min-h-11" onClick={() => void copyCoordinates(selectedPoint)}>
                  <Copy data-icon="inline-start" aria-hidden />
                  {copyState === "copied" ? t("map.copied_coords") : copyState === "failed" ? t("map.copy_failed") : t("map.copy_coordinates")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {copyState === "copied"
                  ? t("map.copied_coords_msg").replace("{coords}", coordinateText(selectedPoint))
                  : copyState === "failed"
                    ? t("map.copy_failed_msg")
                    : t("map.copy_hint")}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {visiblePoints && visiblePoints.length === 0 ? (
        <EmptyState
          title={search || category !== "all" ? t("map.no_match_title") : t("map.no_points_title")}
          description={
            search || category !== "all"
              ? t("map.no_match_desc")
              : t("map.no_points_desc")
          }
          action={
            search || category !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCategory("all")
                  setSearch("")
                  selectPoint(null)
                }}
              >
                {t("map.clear_filters")}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {visiblePoints && visiblePoints.length > 0 ? (
        <section className="space-y-3" aria-label={t("map.points_list")}>
          <h2 className="text-lg font-semibold tracking-tight">
            {t("map.points_list")} <span className="text-sm font-normal text-muted-foreground">({visiblePoints.length})</span>
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {visiblePoints.map((point) => {
              const selected = effectiveSelectedPointId === point.id
              const km = distanceById[point.id]
              return (
                <Card
                  key={point.id}
                  className={cn(
                    "transition-shadow",
                    selected ? "ring-2 ring-primary" : "hover:ring-foreground/15",
                  )}
                >
                  <CardContent className="space-y-2 p-4">
                    <button
                      type="button"
                      className="w-full space-y-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      aria-pressed={selected}
                      aria-label={t("map.select_on_map").replace("{name}", point.name)}
                      onClick={() => selectPoint(point.id)}
                    >
                      <div className="flex items-start gap-2">
                        <MapPin
                          className="mt-0.5 size-5 shrink-0"
                          style={{ color: categoryColor(point.category) }}
                          aria-hidden
                        />
                        <div>
                          <p className="font-medium">{point.name}</p>
                          <p className="text-sm text-muted-foreground">{categoryLabel(point.category, locale)}</p>
                        </div>
                      </div>
                      {point.area ? <p className="text-sm">{point.area}</p> : null}
                      {point.openingHours ? <p className="text-sm text-muted-foreground">{point.openingHours}</p> : null}
                      {point.contactNote ? <p className="text-sm text-muted-foreground">{point.contactNote}</p> : null}
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <p className="text-xs text-muted-foreground">
                        {coordinateText(point)}
                        {typeof km === "number" ? ` · ${formatDistanceKm(km)} ${t("map.away")}` : ""}
                      </p>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          onClick={() => selectPoint(point.id)}
                        >
                          <NavigationArrow className="size-4" aria-hidden />
                          {selected ? t("map.selected") : t("map.navigate")}
                        </button>
                        <a
                          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          href={directionsUrl(point)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={t("map.open_directions_google").replace("{name}", point.name)}
                        >
                          {t("map.google_maps")}
                          <ArrowSquareOut className="size-4" aria-hidden />
                        </a>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </section>
      ) : null}
    </div>
  )
}
