import type { ServicePointRecord } from "@/lib/api"

export const SERVICE_CATEGORY_META: Record<string, { label: string; color: string }> = {
  cfm_desk: { label: "CFM desk", color: "#2563eb" },
  health_post: { label: "Health post", color: "#dc2626" },
  shelter_focal_point: { label: "Shelter focal point", color: "#16a34a" },
  wash_point: { label: "WASH point", color: "#0891b2" },
  food_distribution: { label: "Food distribution", color: "#d97706" },
  protection_desk: { label: "Protection desk", color: "#7c3aed" },
  women_safe_space: { label: "Women & girls safe space", color: "#db2777" },
}

export function categoryLabel(category: string) {
  return SERVICE_CATEGORY_META[category]?.label ?? category.replaceAll("_", " ")
}

export function categoryColor(category: string) {
  return SERVICE_CATEGORY_META[category]?.color ?? "#64748b"
}

export function directionsUrl(point: Pick<ServicePointRecord, "latitude" | "longitude">) {
  return `https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}`
}

export function appleMapsDirectionsUrl(point: Pick<ServicePointRecord, "latitude" | "longitude">) {
  return `https://maps.apple.com/?daddr=${point.latitude},${point.longitude}&dirflg=d`
}

export function osmDirectionsUrl(point: Pick<ServicePointRecord, "latitude" | "longitude">) {
  return `https://www.openstreetmap.org/directions?to=${point.latitude},${point.longitude}`
}

export function geoUrl(point: Pick<ServicePointRecord, "latitude" | "longitude" | "name">) {
  return `geo:${point.latitude},${point.longitude}?q=${point.latitude},${point.longitude}(${encodeURIComponent(point.name)})`
}

export function coordinateText(point: Pick<ServicePointRecord, "latitude" | "longitude">) {
  return `${point.latitude}, ${point.longitude}`
}

export function distanceKm(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
) {
  const toRad = (v: number) => (v * Math.PI) / 180
  const dLat = toRad(to.latitude - from.latitude)
  const dLon = toRad(to.longitude - from.longitude)
  const lat1 = toRad(from.latitude)
  const lat2 = toRad(to.latitude)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function formatDistanceKm(km: number) {
  if (km < 1) return `${Math.round(km * 1000)} m`
  return `${km.toFixed(km < 10 ? 1 : 0)} km`
}
