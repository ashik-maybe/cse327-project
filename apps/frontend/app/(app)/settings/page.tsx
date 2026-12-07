"use client"

import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/lib/auth"
import { intlLocale, useI18n } from "@/lib/i18n"
import { auditLogsApi, authApi, usersApi, type ManagedUser } from "@/lib/api"
import { notificationsSupported, notificationPermission, requestNotificationPermission, showLocalNotification } from "@/lib/notifications"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ErrorState, LoadingState } from "@/components/states"
import { useState } from "react"

function formatDate(value: string | undefined, locale: string) {
  if (!value) return ""
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value))
}

export default function SettingsPage() {
  const router = useRouter()
  const { user, isLoading, refresh } = useAuth()
  const { locale, setLocale, t } = useI18n()
  const queryClient = useQueryClient()
  const isLead = user?.role === "team_lead"
  const [draftRoles, setDraftRoles] = useState<Record<string, ManagedUser["role"]>>({})
  const [newPassword, setNewPassword] = useState("")
  const [currentPassword, setCurrentPassword] = useState("")
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null)
  const [notifPermission, setNotifPermission] = useState(() => notificationPermission())
  const [notifMessage, setNotifMessage] = useState<string | null>(null)

  const usersQuery = useQuery({
    queryKey: ["users", "admin"],
    queryFn: usersApi.list,
    enabled: isLead,
  })

  const auditQuery = useQuery({
    queryKey: ["audit-logs"],
    queryFn: () => auditLogsApi.list(50),
    enabled: isLead,
  })

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: ManagedUser["role"] }) => usersApi.updateRole(id, role),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      void queryClient.invalidateQueries({ queryKey: ["auth", "me"] })
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] })
    },
  })

  const disableMutation = useMutation({
    mutationFn: ({ id, disabled }: { id: string; disabled: boolean }) => usersApi.setDisabled(id, disabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] })
    },
  })

  const resetPasswordMutation = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) => usersApi.resetPassword(id, password),
    onSuccess: async (_data, variables) => {
      if (variables.id === user?.id) {
        await handleSessionInvalidation(true)
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] })
    },
  })

  async function handleSessionInvalidation(self: boolean) {
    if (!self) return
    await authApi.logout().catch(() => undefined)
    queryClient.clear()
    router.replace("/login")
  }

  const revokeSessionsMutation = useMutation({
    mutationFn: (id: string) => usersApi.revokeSessions(id),
    onSuccess: async (data) => {
      if (data.self) {
        await handleSessionInvalidation(true)
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] })
    },
  })

  const revokeAllMutation = useMutation({
    mutationFn: () => usersApi.revokeAllSessions(),
    onSuccess: async (data) => {
      if (data.selfIncluded) {
        await handleSessionInvalidation(true)
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] })
    },
  })

  const selfResetMutation = useMutation({
    mutationFn: (input: { password: string; currentPassword?: string }) =>
      authApi.resetPassword(input.password, input.currentPassword),
    onSuccess: async () => {
      setNewPassword("")
      setCurrentPassword("")
      setPasswordMessage(t("settings.password_updated"))
      await refresh()
    },
    onError: (err) => {
      setPasswordMessage(err instanceof Error ? err.message : t("settings.password_update_failed"))
    },
  })

  async function handleAdminResetPassword(target: ManagedUser) {
    const password = window.prompt(`Set a temporary password for ${target.name} (min 8 chars). They will be required to reset it.`)
    if (!password) return
    if (password.length < 8) {
      window.alert("Password must be at least 8 characters.")
      return
    }
    resetPasswordMutation.mutate({ id: target.id, password })
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("settings.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("settings.subtitle")}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.account")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p>
            <span className="text-muted-foreground">{t("settings.name")}: </span>
            {isLoading ? t("common.loading") : (user?.name ?? t("settings.not_signed_in"))}
          </p>
          <p>
            <span className="text-muted-foreground">{t("settings.email")}: </span>
            {user?.email ?? "—"}
          </p>
          <p>
            <span className="text-muted-foreground">{t("settings.role")}: </span>
            {user?.role === "team_lead" ? t("role.team_lead") : t("role.volunteer")}
          </p>
          {user?.mustResetPassword ? (
            <p className="text-amber-700 dark:text-amber-300">{t("settings.password_reset_notice")}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.password")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {user?.mustResetPassword ? t("settings.password_reset_required") : t("settings.password_help")}
          </p>
          {!user?.mustResetPassword ? (
            <div className="space-y-1.5">
              <Label htmlFor="current-password">{t("settings.current_password")}</Label>
              <Input
                id="current-password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={t("settings.current_password_placeholder")}
                autoComplete="current-password"
              />
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="new-password">{t("settings.new_password")}</Label>
            <Input
              id="new-password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t("settings.new_password_placeholder")}
              autoComplete="new-password"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              className="min-h-11"
              onClick={() => {
                setPasswordMessage(null)
                if (newPassword.length < 8) {
                  setPasswordMessage(t("settings.password_too_short"))
                  return
                }
                if (!user?.mustResetPassword && !currentPassword) {
                  setPasswordMessage(t("settings.current_password_required"))
                  return
                }
                selfResetMutation.mutate({
                  password: newPassword,
                  currentPassword: user?.mustResetPassword ? undefined : currentPassword,
                })
              }}
              disabled={selfResetMutation.isPending}
            >
              {selfResetMutation.isPending ? t("settings.saving") : t("settings.update_password")}
            </Button>
            {passwordMessage ? <p className="text-sm text-muted-foreground" role="status">{passwordMessage}</p> : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.language")}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-4 text-sm">
          <span className="text-muted-foreground">{t("settings.language_help")}</span>
          <div className="flex gap-2">
            <Button size="sm" className="min-h-11" variant={locale === "en" ? "default" : "outline"} onClick={() => setLocale("en")}>English</Button>
            <Button size="sm" className="min-h-11" variant={locale === "bn" ? "default" : "outline"} onClick={() => setLocale("bn")}>বাংলা</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.appearance")}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-4 text-sm">
          <span className="text-muted-foreground">{t("settings.theme_help")}</span>
          <ThemeToggle />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.notifications")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">{t("settings.notifications_help")}</p>
          {!notificationsSupported() ? (
            <p className="text-muted-foreground">{t("settings.notifications_not_supported")}</p>
          ) : (
            <>
              <p>
                <span className="text-muted-foreground">{t("settings.notifications_permission")}: </span>
                <span className="font-medium">
                  {notifPermission === "granted"
                    ? t("settings.notifications_granted")
                    : notifPermission === "denied"
                      ? t("settings.notifications_denied_label")
                      : t("settings.notifications_default")}
                </span>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  onClick={async () => {
                    setNotifMessage(null)
                    const p = await requestNotificationPermission()
                    setNotifPermission(p)
                  }}
                >
                  {t("settings.notifications_enable")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  disabled={notifPermission !== "granted"}
                  onClick={async () => {
                    const ok = await showLocalNotification("CampBridge", "This is a local test notification.")
                    setNotifMessage(ok ? t("settings.notifications_test_sent") : t("settings.notifications_test_failed"))
                  }}
                >
                  {t("settings.notifications_test")}
                </Button>
              </div>
              {notifPermission === "denied" ? <p className="text-xs text-amber-700 dark:text-amber-300">{t("settings.notifications_denied")}</p> : null}
              {notifMessage ? <p className="text-xs text-muted-foreground" role="status">{notifMessage}</p> : null}
            </>
          )}
        </CardContent>
      </Card>

      {isLead ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.admin_roles")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("settings.admin_roles_help")}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="min-h-11"
                disabled={revokeAllMutation.isPending}
                onClick={() => {
                  if (!window.confirm("Revoke sessions for all users, including your current session? Everyone will need to log in again.")) return
                  revokeAllMutation.mutate()
                }}
              >
                {revokeAllMutation.isPending ? "Revoking..." : "Revoke all sessions"}
              </Button>
            </div>
            {revokeAllMutation.isError ? <p className="text-sm text-destructive" role="alert">{revokeAllMutation.error instanceof Error ? revokeAllMutation.error.message : "Could not revoke sessions."}</p> : null}
            {usersQuery.isLoading ? <LoadingState label={t("common.loading")} /> : null}
            {usersQuery.isError ? <ErrorState title="Could not load users" description="Try again." action={<Button size="sm" variant="outline" onClick={() => void usersQuery.refetch()}>Retry</Button>} /> : null}
            <ul className="space-y-2">
              {usersQuery.data?.map((u) => {
                const value = draftRoles[u.id] ?? u.role
                const dirty = value !== u.role
                const isSelf = u.id === user?.id
                return (
                  <li key={u.id} className="space-y-3 rounded-md border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{u.name}{isSelf ? " (you)" : ""}</p>
                        <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                        <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                          {u.isDisabled ? <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive">Disabled</span> : <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">Active</span>}
                          {u.mustResetPassword ? <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">Reset required</span> : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Select value={value} onValueChange={(v) => v && setDraftRoles((prev) => ({ ...prev, [u.id]: v as ManagedUser["role"] }))}>
                          <SelectTrigger className="w-36" aria-label={`Role for ${u.name}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="volunteer">{t("role.volunteer")}</SelectItem>
                            <SelectItem value="team_lead">{t("role.team_lead")}</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-11"
                          disabled={!dirty || roleMutation.isPending}
                          onClick={() => roleMutation.mutate({ id: u.id, role: value })}
                        >
                          {roleMutation.isPending ? t("settings.saving") : t("settings.save_role")}
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11"
                        disabled={disableMutation.isPending || (isSelf && !u.isDisabled)}
                        onClick={() => {
                          if (!u.isDisabled && !window.confirm(`Disable ${u.name}? They will be signed out and blocked from login.`)) return
                          disableMutation.mutate({ id: u.id, disabled: !u.isDisabled })
                        }}
                      >
                        {u.isDisabled ? "Enable" : "Disable"}
                      </Button>
                      <Button size="sm" variant="outline" className="min-h-11" disabled={resetPasswordMutation.isPending} onClick={() => void handleAdminResetPassword(u)}>
                        Set temp password
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11"
                        disabled={revokeSessionsMutation.isPending}
                        onClick={() => {
                          const message = isSelf
                            ? "Revoke your own sessions? You will be signed out."
                            : `Revoke sessions for ${u.name}?`
                          if (!window.confirm(message)) return
                          revokeSessionsMutation.mutate(u.id)
                        }}
                      >
                        Revoke sessions
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
            {roleMutation.isError ? <p className="text-sm text-destructive" role="alert">{roleMutation.error instanceof Error ? roleMutation.error.message : "Could not update role."}</p> : null}
            {disableMutation.isError ? <p className="text-sm text-destructive" role="alert">{disableMutation.error instanceof Error ? disableMutation.error.message : "Could not update user status."}</p> : null}
            {resetPasswordMutation.isError ? <p className="text-sm text-destructive" role="alert">{resetPasswordMutation.error instanceof Error ? resetPasswordMutation.error.message : "Could not reset password."}</p> : null}
            {revokeSessionsMutation.isError ? <p className="text-sm text-destructive" role="alert">{revokeSessionsMutation.error instanceof Error ? revokeSessionsMutation.error.message : "Could not revoke sessions."}</p> : null}
          </CardContent>
        </Card>
      ) : null}

      {isLead ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.audit_log")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("settings.audit_log_help")}</p>
            {auditQuery.isLoading ? <LoadingState label={t("settings.audit_loading")} /> : null}
            {auditQuery.isError ? <ErrorState title={t("settings.audit_error")} description={t("common.try_again")} action={<Button size="sm" variant="outline" onClick={() => void auditQuery.refetch()}>{t("action.retry")}</Button>} /> : null}
            {!auditQuery.isLoading && !auditQuery.isError && (auditQuery.data?.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t("settings.audit_none")}</p>
            ) : null}
            <ul className="space-y-2">
              {auditQuery.data?.map((entry) => (
                <li key={entry.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{entry.action}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(entry.createdAt, locale)}</p>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Actor: {entry.actorName ?? entry.actorEmail ?? entry.actorUserId ?? "system"} · Target: {entry.targetType}{entry.targetId ? ` (${entry.targetId.slice(0, 8)}…)` : ""}
                  </p>
                  {entry.details ? <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs text-muted-foreground">{JSON.stringify(entry.details)}</pre> : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
