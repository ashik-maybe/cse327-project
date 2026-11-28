"use client"

import Link from "next/link"
import dynamic from "next/dynamic"
import { useEffect, useMemo, useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { ArrowSquareOut, Crosshair, MapPin, SlidersHorizontal, WifiSlash, X } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import { categoryColor, categoryLabel, directionsUrl, distanceKm, formatDistanceKm, SERVICE_CATEGORY_META } from "@/components/map/categories"
import { useAuth } from "@/lib/auth"
import { servicePointsApi, type ServicePointRecord } from "@/lib/api"
import { cn } from "@/lib/utils"

const ServiceMap = dynamic(() => import("@/components/map/service-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[420px] items-center justify-center">
      <LoadingState label="Loading map…" />
    </div>
  ),
})

const CATEGORY_FILTERS = [{ key: "all", label: "All points" }, ...Object.entries(SERVICE_CATEGORY_META).map(([key, meta]) => ({ key, label: meta.label }))]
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
  const [category, setCategory] = useState("all")
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [geoLoading, setGeoLoading] = useState(false)
  const [sortNearMe, setSortNearMe] = useState(false)
  const [isOnline, setIsOnline] = useState(true)
  const isLead = user?.role === "team_lead"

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
      return [p.name, p.area ?? "", categoryLabel(p.category), p.openingHours ?? "", p.contactNote ?? ""].some((v) =>
        v.toLowerCase().includes(q),
      )
    })
    if (sortNearMe && userLocation) {
      list = [...list].sort((a, b) => (distanceById[a.id] ?? Infinity) - (distanceById[b.id] ?? Infinity))
    }
    return list
  }, [points, search, sortNearMe, userLocation, distanceById])

  const effectiveSelectedPointId =
    selectedPointId && visiblePoints?.some((point) => point.id === selectedPointId) ? selectedPointId : null

  const requestLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("Geolocation is not available in this browser.")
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
        setGeoError(err.code === err.PERMISSION_DENIED ? "Location permission was denied." : "Could not get current location.")
        setGeoLoading(false)
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Service map</h1>
          <p className="text-sm text-muted-foreground">Find active service points for referrals.</p>
        </div>
        {isLead ? (
          <Button variant="outline" size="sm" render={<Link href="/map/manage" />}>
            <SlidersHorizontal data-icon="inline-start" aria-hidden />
            Manage points
          </Button>
        ) : null}
      </div>

      {!isOnline ? (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <WifiSlash className="size-4" aria-hidden />
          You are offline. Showing last saved map data when available.
        </div>
      ) : null}

      {usingCache ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Showing saved map data{cached?.savedAt ? ` from ${new Date(cached.savedAt).toLocaleString()}` : ""}. Live refresh failed.
        </div>
      ) : null}

      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by service category">
          {CATEGORY_FILTERS.map((filter) => {
            const active = category === filter.key
            return (
              <Button
                key={filter.key}
                size="sm"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => {
                  setCategory(filter.key)
                  setSelectedPointId(null)
                }}
              >
                {filter.label}
              </Button>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or area"
            className="max-w-xs"
            aria-label="Search service points"
          />
          <Button variant={sortNearMe ? "default" : "outline"} size="sm" onClick={requestLocation} disabled={geoLoading}>
            <Crosshair data-icon="inline-start" aria-hidden />
            {geoLoading ? "Locating…" : "Near me"}
          </Button>
          {sortNearMe && userLocation ? (
            <Button variant="ghost" size="sm" onClick={() => setSortNearMe(false)}>Clear sort</Button>
          ) : null}
          {category !== "all" ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setCategory("all")
                setSelectedPointId(null)
              }}
            >
              <X data-icon="inline-start" aria-hidden />
              Clear filter
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span aria-live="polite">
            {typeof visiblePoints?.length === "number"
              ? `${visiblePoints.length} result${visiblePoints.length === 1 ? "" : "s"}`
              : "Loading results…"}
          </span>
          {userLocation ? <span>Sorted by distance when “Near me” is active.</span> : null}
          {geoError ? <span className="text-destructive">{geoError}</span> : null}
        </div>
      </div>

      {query.isError && !usingCache ? (
        <ErrorState
          title="Could not load service points"
          description="Check your connection and try again."
          action={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      <Card className="relative z-0 overflow-hidden p-0">
        <CardContent className="h-[320px] p-0 sm:h-[420px]">
          {query.isLoading && !points ? (
            <div className="flex h-full items-center justify-center" aria-busy="true">
              <LoadingState label="Loading service points…" />
            </div>
          ) : null}
          {query.isError && !usingCache ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
              Map unavailable. Use the list below or retry.
            </div>
          ) : null}
          {visiblePoints ? (
            <ServiceMap
              points={visiblePoints}
              selectedPointId={effectiveSelectedPointId}
              onSelect={setSelectedPointId}
              userLocation={userLocation}
              distanceById={distanceById}
            />
          ) : null}
        </CardContent>
      </Card>

      {visiblePoints && visiblePoints.length === 0 ? (
        <EmptyState
          title={search || category !== "all" ? "No points match this view" : "No service points yet"}
          description={
            search || category !== "all"
              ? "Try a different search, category, or clear filters."
              : "Active service points will appear here when they are added."
          }
          action={
            search || category !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCategory("all")
                  setSearch("")
                  setSelectedPointId(null)
                }}
              >
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {visiblePoints && visiblePoints.length > 0 ? (
        <section className="space-y-3" aria-label="Service point list">
          <h2 className="text-lg font-semibold tracking-tight">
            Points list <span className="text-sm font-normal text-muted-foreground">({visiblePoints.length})</span>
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
                      aria-label={`Select ${point.name} on map`}
                      onClick={() => setSelectedPointId(point.id)}
                    >
                      <div className="flex items-start gap-2">
                        <MapPin
                          className="mt-0.5 size-5 shrink-0"
                          style={{ color: categoryColor(point.category) }}
                          aria-hidden
                        />
                        <div>
                          <p className="font-medium">{point.name}</p>
                          <p className="text-sm text-muted-foreground">{categoryLabel(point.category)}</p>
                        </div>
                      </div>
                      {point.area ? <p className="text-sm">{point.area}</p> : null}
                      {point.openingHours ? <p className="text-sm text-muted-foreground">{point.openingHours}</p> : null}
                      {point.contactNote ? <p className="text-sm text-muted-foreground">{point.contactNote}</p> : null}
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <p className="text-xs text-muted-foreground">
                        {point.latitude.toFixed(4)}, {point.longitude.toFixed(4)}
                        {typeof km === "number" ? ` · ${formatDistanceKm(km)} away` : ""}
                      </p>
                      <a
                        className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
                        href={directionsUrl(point)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Directions
                        <ArrowSquareOut className="size-4" aria-hidden />
                      </a>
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
