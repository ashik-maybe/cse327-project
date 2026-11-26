"use client"

import L from "leaflet"
import { useEffect, useRef, type MutableRefObject } from "react"
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet"
import "leaflet/dist/leaflet.css"
import type { ServicePointRecord } from "@/lib/api"
import { categoryColor, categoryLabel, directionsUrl } from "./categories"

const CAMP_CENTER: [number, number] = [21.1952, 92.1523]

function markerIcon(color: string, selected = false) {
  const size = selected ? 24 : 18
  const border = selected ? "3px solid #111827" : "2px solid #fff"

  return L.divIcon({
    className: "",
    html: `<span style="display:block;width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:${border};box-shadow:0 0 0 2px rgba(0,0,0,0.25);box-sizing:border-box"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2 + 2)],
  })
}

function BoundsController({
  points,
  selectedPointId,
}: {
  points: ServicePointRecord[]
  selectedPointId: string | null
}) {
  const map = useMap()

  useEffect(() => {
    if (selectedPointId) return
    if (points.length === 0) {
      map.setView(CAMP_CENTER, 14)
      return
    }
    const bounds = L.latLngBounds(points.map((point) => [point.latitude, point.longitude]))
    if (points.length === 1) {
      map.setView(bounds.getCenter(), 15)
      return
    }
    map.fitBounds(bounds.pad(0.2), { maxZoom: 16 })
  }, [map, points, selectedPointId])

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

    map.flyTo([point.latitude, point.longitude], Math.max(map.getZoom(), 15), { duration: 0.6 })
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
}

export default function ServiceMap({ points, selectedPointId, onSelect }: ServiceMapProps) {
  const markerRefs = useRef<Record<string, L.Marker | null>>({})

  return (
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
      <BoundsController points={points} selectedPointId={selectedPointId} />
      <SelectionController points={points} selectedPointId={selectedPointId} markerRefs={markerRefs} />
      {points.map((point) => (
        <Marker
          key={point.id}
          position={[point.latitude, point.longitude]}
          icon={markerIcon(categoryColor(point.category), selectedPointId === point.id)}
          title={`${point.name} (${categoryLabel(point.category)})`}
          alt={`${point.name}, ${categoryLabel(point.category)}`}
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
              <p>{categoryLabel(point.category)}</p>
              {point.area ? <p>{point.area}</p> : null}
              {point.openingHours ? <p>{point.openingHours}</p> : null}
              <a href={directionsUrl(point)} target="_blank" rel="noreferrer">
                Directions
              </a>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  )
}
