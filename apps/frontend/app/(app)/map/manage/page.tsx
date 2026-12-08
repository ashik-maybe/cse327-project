"use client"

import Link from "next/link"
import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, Crosshair, FloppyDisk, PencilSimple, Plus, X } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { EmptyState, ErrorState, LoadingState } from "@/components/states"
import { SERVICE_CATEGORY_META, categoryLabel } from "@/components/map/categories"
import { useAuth } from "@/lib/auth"
import { useI18n } from "@/lib/i18n"
import { ApiError, servicePointsApi, type ServicePointRecord } from "@/lib/api"
import type { CreateServicePointInput } from "@campbridge/shared"

type ServiceCategory = CreateServicePointInput["category"]

type PointForm = {
  name: string
  category: ServiceCategory
  area: string
  description: string
  contactNote: string
  openingHours: string
  latitude: string
  longitude: string
  active: string
}

const EMPTY_FORM: PointForm = {
  name: "",
  category: "health_post",
  area: "",
  description: "",
  contactNote: "",
  openingHours: "",
  latitude: "21.1952",
  longitude: "92.1523",
  active: "active",
}

function toForm(point: ServicePointRecord): PointForm {
  return {
    name: point.name,
    category: point.category as ServiceCategory,
    area: point.area ?? "",
    description: point.description ?? "",
    contactNote: point.contactNote ?? "",
    openingHours: point.openingHours ?? "",
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    active: point.isActive ? "active" : "inactive",
  }
}

export default function ManageMapPage() {
  const { user, isLoading: authLoading } = useAuth()
  const { locale, t } = useI18n()
  const isLead = user?.role === "team_lead"
  const queryClient = useQueryClient()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<PointForm>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [formSuccess, setFormSuccess] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [toggleErrorById, setToggleErrorById] = useState<Record<string, string>>({})
  const [geoError, setGeoError] = useState<string | null>(null)
  const [geoLoading, setGeoLoading] = useState(false)
  const [confirmDeactivate, setConfirmDeactivate] = useState<ServicePointRecord | null>(null)

  const query = useQuery({
    queryKey: ["service-points", "manage"],
    queryFn: () => servicePointsApi.list({ includeInactive: true }),
    enabled: isLead,
  })

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["service-points"] })
  }

  const useCurrentLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError(t("map_manage.geo_unavailable"))
      return
    }
    setGeoError(null)
    setGeoLoading(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({ ...f, latitude: String(Number(pos.coords.latitude.toFixed(6))), longitude: String(Number(pos.coords.longitude.toFixed(6))) }))
        setGeoLoading(false)
      },
      (err) => {
        setGeoError(err.code === err.PERMISSION_DENIED ? t("map_manage.geo_denied") : t("map_manage.geo_failed"))
        setGeoLoading(false)
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const latitude = Number(form.latitude)
      const longitude = Number(form.longitude)
      if (!form.name.trim()) throw new ApiError(t("map_manage.err_name_required"), "VALIDATION_ERROR", 400)
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        throw new ApiError(t("map_manage.err_latitude"), "VALIDATION_ERROR", 400)
      }
      if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        throw new ApiError(t("map_manage.err_longitude"), "VALIDATION_ERROR", 400)
      }
      const payload = {
        name: form.name.trim(),
        category: form.category,
        latitude,
        longitude,
        area: form.area.trim() || undefined,
        description: form.description.trim() || undefined,
        contactNote: form.contactNote.trim() || undefined,
        openingHours: form.openingHours.trim() || undefined,
      }
      if (editingId) {
        return servicePointsApi.update(editingId, { ...payload, isActive: form.active === "active" })
      }
      return servicePointsApi.create(payload)
    },
    onSuccess: () => {
      const wasEditing = Boolean(editingId)
      setEditingId(null)
      setForm(EMPTY_FORM)
      setFormError(null)
      setFormSuccess(wasEditing ? t("map_manage.saved_updated") : t("map_manage.saved_added"))
      invalidate()
    },
    onError: (error) => {
      setFormSuccess(null)
      setFormError(error instanceof Error ? error.message : t("map_manage.err_save"))
    },
  })

  const toggleMutation = useMutation({
    mutationFn: (point: ServicePointRecord) => servicePointsApi.update(point.id, { isActive: !point.isActive }),
    onMutate: (point) => {
      setTogglingId(point.id)
      setFormSuccess(null)
      setToggleErrorById((prev) => {
        const next = { ...prev }
        delete next[point.id]
        return next
      })
    },
    onSuccess: (_data, point) => {
      setFormSuccess(point.isActive ? t("map_manage.saved_deactivated") : t("map_manage.saved_reactivated"))
      invalidate()
    },
    onError: (error, point) => {
      setToggleErrorById((prev) => ({
        ...prev,
        [point.id]: error instanceof Error ? error.message : t("map_manage.err_update"),
      }))
    },
    onSettled: () => {
      setTogglingId(null)
    },
  })

  if (authLoading) {
    return <LoadingState label={t("map_manage.loading")} />
  }

  if (!isLead) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" render={<Link href="/map" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("map_manage.back_to_map")}
        </Button>
        <ErrorState title={t("map_manage.leads_only")} description={t("map_manage.leads_only_desc")} />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" render={<Link href="/map" />}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t("map_manage.back_to_map")}
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">{t("map_manage.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("map_manage.subtitle")}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{editingId ? t("map_manage.edit_point") : t("map_manage.add_point_title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault()
              saveMutation.mutate()
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="name">{t("map_manage.name")}</Label>
              <Input id="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="category">{t("map_manage.category")}</Label>
              <Select value={form.category} onValueChange={(value) => value && setForm({ ...form, category: value as ServiceCategory })}>
                <SelectTrigger id="category" className="w-full">
                  <SelectValue>
                    {Object.keys(SERVICE_CATEGORY_META).includes(form.category)
                      ? categoryLabel(form.category, locale)
                      : form.category}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.keys(SERVICE_CATEGORY_META).map((key) => (
                    <SelectItem key={key} value={key}>
                      {categoryLabel(key, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="area">{t("map_manage.area")}</Label>
              <Input id="area" value={form.area} onChange={(event) => setForm({ ...form, area: event.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="openingHours">{t("map_manage.opening_hours")}</Label>
              <Input
                id="openingHours"
                value={form.openingHours}
                placeholder="08:00-18:00"
                onChange={(event) => setForm({ ...form, openingHours: event.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <Label>{t("map_manage.coordinates")}</Label>
                <Button type="button" variant="outline" size="xs" onClick={useCurrentLocation} disabled={geoLoading}>
                  <Crosshair data-icon="inline-start" aria-hidden />
                  {geoLoading ? t("map_manage.locating") : t("map_manage.use_gps")}
                </Button>
              </div>
              {geoError ? <p role="alert" className="text-xs text-destructive">{geoError}</p> : null}
            </div>
            <div className="space-y-1">
              <Label htmlFor="latitude">{t("map_manage.latitude")}</Label>
              <Input
                id="latitude"
                type="number"
                step="any"
                min="-90"
                max="90"
                value={form.latitude}
                onChange={(event) => setForm({ ...form, latitude: event.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="longitude">{t("map_manage.longitude")}</Label>
              <Input
                id="longitude"
                type="number"
                step="any"
                min="-180"
                max="180"
                value={form.longitude}
                onChange={(event) => setForm({ ...form, longitude: event.target.value })}
                required
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="contactNote">{t("map_manage.contact_note")}</Label>
              <Textarea
                id="contactNote"
                rows={2}
                value={form.contactNote}
                onChange={(event) => setForm({ ...form, contactNote: event.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="description">{t("map_manage.description")}</Label>
              <Textarea
                id="description"
                rows={2}
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
              />
            </div>
            {editingId ? (
              <div className="space-y-1">
                <Label htmlFor="active">{t("map_manage.status")}</Label>
                <Select value={form.active} onValueChange={(value) => value && setForm({ ...form, active: value })}>
                  <SelectTrigger id="active" className="w-full">
                    <SelectValue>
                      {form.active === "active"
                        ? t("map_manage.active")
                        : form.active === "inactive"
                          ? t("map_manage.inactive")
                          : form.active}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">{t("map_manage.active")}</SelectItem>
                    <SelectItem value="inactive">{t("map_manage.inactive")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {formError ? (
              <p className="text-sm text-destructive sm:col-span-2" role="alert">
                {formError}
              </p>
            ) : null}
            {formSuccess ? (
              <p className="text-sm text-success sm:col-span-2" role="status" aria-live="polite">
                {formSuccess}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" disabled={saveMutation.isPending} onClick={() => setFormSuccess(null)}>
                {editingId ? <FloppyDisk data-icon="inline-start" aria-hidden /> : <Plus data-icon="inline-start" aria-hidden />}
                {saveMutation.isPending ? t("map_manage.saving") : editingId ? t("map_manage.save_changes") : t("map_manage.add_point")}
              </Button>
              {editingId ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditingId(null)
                    setForm(EMPTY_FORM)
                    setFormError(null)
                    setFormSuccess(null)
                  }}
                >
                  <X data-icon="inline-start" aria-hidden />
                  {t("map_manage.cancel")}
                </Button>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      {query.isLoading ? <LoadingState label={t("map_manage.loading_points")} /> : null}
      {query.isError ? <ErrorState title={t("map_manage.load_error_title")} description={t("map_manage.load_error_desc")} /> : null}
      {query.data && query.data.length === 0 ? (
        <EmptyState title={t("map_manage.none_title")} description={t("map_manage.none_desc")} />
      ) : null}

      {query.data && query.data.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {query.data.map((point) => (
            <Card key={point.id}>
              <CardContent className="space-y-2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{point.name}</p>
                    <p className="text-sm text-muted-foreground">{categoryLabel(point.category, locale)}</p>
                  </div>
                  <span className="rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    {point.isActive ? t("map_manage.active") : t("map_manage.inactive")}
                  </span>
                </div>
                {point.area ? <p className="text-sm">{point.area}</p> : null}
                <p className="text-xs text-muted-foreground">
                  {point.latitude.toFixed(4)}, {point.longitude.toFixed(4)}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingId(point.id)
                      setForm(toForm(point))
                      setFormError(null)
                      setFormSuccess(null)
                    }}
                  >
                    <PencilSimple data-icon="inline-start" aria-hidden />
                    {t("map_manage.edit")}
                  </Button>
                  <Button
                    size="sm"
                    variant={point.isActive ? "destructive" : "secondary"}
                    disabled={togglingId === point.id}
                    onClick={() => {
                      if (point.isActive) {
                        setConfirmDeactivate(point)
                        return
                      }
                      toggleMutation.mutate(point)
                    }}
                  >
                    {togglingId === point.id
                      ? point.isActive
                        ? t("map_manage.deactivating")
                        : t("map_manage.reactivating")
                      : point.isActive
                        ? t("map_manage.deactivate")
                        : t("map_manage.reactivate")}
                  </Button>
                </div>
                {toggleErrorById[point.id] ? (
                  <p className="text-sm text-destructive" role="alert">
                    {toggleErrorById[point.id]}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      <Dialog open={!!confirmDeactivate} onOpenChange={(open) => { if (!open) setConfirmDeactivate(null) }}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("map.deactivate_title")}</DialogTitle>
            <DialogDescription>
              {confirmDeactivate ? t("map.deactivate_desc").replace("{name}", confirmDeactivate.name) : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmDeactivate(null)}>
              {t("action.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={toggleMutation.isPending}
              onClick={() => {
                if (confirmDeactivate) {
                  toggleMutation.mutate(confirmDeactivate)
                  setConfirmDeactivate(null)
                }
              }}
            >
              {t("map.deactivate_action")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
