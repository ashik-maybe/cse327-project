"use client"

import L from "leaflet"
import { useEffect, useRef, type MutableRefObject } from "react"
import { CircleMarker, MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet"
import "leaflet/dist/leaflet.css"
import type { ServicePointRecord } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import {
  appleMapsDirectionsUrl,
  categoryColor,
  categoryLabel,
  coordinateText,
  directionsUrl,
  formatDistanceKm,
  osmDirectionsUrl,
} from "./categories"

const CAMP_CENTER: [number, number] = [21.1952, 92.1523]

function markerIcon(color: string, selected = false) {
  const dot = selected ? 24 : 18
  const hit = 44
  const border = selected ? "3px solid #111827" : "2px solid #fff"

  return L.divIcon({
    className: "",
    html: `<span style="display:flex;align-items:center;justify-content:center;width:${hit}px;height:${hit}px;background:transparent"><span style="display:block;width:${dot}px;height:${dot}px;border-radius:9999px;background:${color};border:${border};box-shadow:0 0 0 2px rgba(0,0,0,0.25);box-sizing:border-box"></span></span>`,
    iconSize: [hit, hit],
    iconAnchor: [hit / 2, hit / 2],
    popupAnchor: [0, -(dot / 2 + 2)],
  })
}

function BoundsController({
  points,
  selectedPointId,
  userLocation,
}: {
  points: ServicePointRecord[]
  selectedPointId: string | null
  userLocation: { latitude: number; longitude: number } | null
}) {
  const map = useMap()

  useEffect(() => {
    if (selectedPointId) return
    if (points.length === 0 && !userLocation) {
      map.setView(CAMP_CENTER, 14)
      return
    }
    const coords: [number, number][] = points.map((point) => [point.latitude, point.longitude])
    if (userLocation) coords.push([userLocation.latitude, userLocation.longitude])
    if (coords.length === 0) {
      map.setView(CAMP_CENTER, 14)
      return
    }
    const bounds = L.latLngBounds(coords)
    if (coords.length === 1) {
      map.setView(bounds.getCenter(), 15)
      return
    }
    map.fitBounds(bounds.pad(0.2), { maxZoom: 16 })
  }, [map, points, selectedPointId, userLocation])

  return null
}

function SelectionController({
  points,
  selectedPointId,
  markerRefs,
}: {
  points: ServicePointRecord[]
  selectedPointId: string | null
  markerRefs: MutableRefObject<Record<string, L.Marker | null>>
}) {
  const map = useMap()

  useEffect(() => {
    if (!selectedPointId) return
    const point = points.find((entry) => entry.id === selectedPointId)
    if (!point) return

    const target: [number, number] = [point.latitude, point.longitude]
    const zoom = Math.max(map.getZoom(), 15)
    const prefersReducedMotion =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (prefersReducedMotion) {
      map.setView(target, zoom, { animate: false })
    } else {
      map.flyTo(target, zoom, { duration: 0.6 })
    }
    const marker = markerRefs.current[selectedPointId]
    // Open after movement starts so the popup is anchored to the destination.
    marker?.openPopup()
  }, [map, markerRefs, points, selectedPointId])

  return null
}

type ServiceMapProps = {
  points: ServicePointRecord[]
  selectedPointId: string | null
  onSelect: (id: string) => void
  userLocation?: { latitude: number; longitude: number } | null
  distanceById?: Record<string, number>
}

export default function ServiceMap({ points, selectedPointId, onSelect, userLocation = null, distanceById = {} }: ServiceMapProps) {
  const markerRefs = useRef<Record<string, L.Marker | null>>({})
  const { t, locale } = useI18n()

  return (
    <div role="region" aria-label={t("map.region_label")} className="h-full w-full">
    <MapContainer
      center={CAMP_CENTER}
      zoom={14}
      scrollWheelZoom={false}
      style={{ height: "100%", width: "100%" }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <BoundsController points={points} selectedPointId={selectedPointId} userLocation={userLocation} />
      <SelectionController points={points} selectedPointId={selectedPointId} markerRefs={markerRefs} />
      {userLocation ? (
        <CircleMarker
          center={[userLocation.latitude, userLocation.longitude]}
          radius={8}
          pathOptions={{ color: "#1d4ed8", fillColor: "#3b82f6", fillOpacity: 0.9, weight: 2 }}
        >
          <Popup>{t("map.you_are_here")}</Popup>
        </CircleMarker>
      ) : null}
      {points.map((point) => (
        <Marker
          key={point.id}
          position={[point.latitude, point.longitude]}
          icon={markerIcon(categoryColor(point.category), selectedPointId === point.id)}
          title={`${point.name} (${categoryLabel(point.category, locale)})`}
          alt={`${point.name}, ${categoryLabel(point.category, locale)}`}
          keyboard
          ref={(instance) => {
            markerRefs.current[point.id] = instance
          }}
          eventHandlers={{
            click: () => onSelect(point.id),
          }}
        >
          <Popup>
            <div className="space-y-1">
              <p className="font-semibold">{point.name}</p>
              <p>{categoryLabel(point.category, locale)}</p>
              {point.area ? <p>{point.area}</p> : null}
              {point.openingHours ? <p>{point.openingHours}</p> : null}
              {typeof distanceById[point.id] === "number" ? <p>{formatDistanceKm(distanceById[point.id])} {t("map.away")}</p> : null}
              <p className="text-xs">{coordinateText(point)}</p>
              <div className="flex flex-wrap gap-x-2 gap-y-1">
                <a
                  href={directionsUrl(point)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Google Maps
                </a>
                <a
                  href={appleMapsDirectionsUrl(point)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Apple Maps
                </a>
                <a
                  href={osmDirectionsUrl(point)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  OpenStreetMap
                </a>
              </div>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
    </div>
  )
}
