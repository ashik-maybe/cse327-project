"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/lib/auth"
import { useI18n } from "@/lib/i18n"
import { usersApi, type ManagedUser } from "@/lib/api"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ErrorState, LoadingState } from "@/components/states"
import { useState } from "react"

export default function SettingsPage() {
  const { user, isLoading } = useAuth()
  const { locale, setLocale, t } = useI18n()
  const queryClient = useQueryClient()
  const isLead = user?.role === "team_lead"
  const [draftRoles, setDraftRoles] = useState<Record<string, ManagedUser["role"]>>({})

  const usersQuery = useQuery({
    queryKey: ["users", "admin"],
    queryFn: usersApi.list,
    enabled: isLead,
  })

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: ManagedUser["role"] }) => usersApi.updateRole(id, role),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      void queryClient.invalidateQueries({ queryKey: ["auth", "me"] })
    },
  })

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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.language")}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-4 text-sm">
          <span className="text-muted-foreground">{t("settings.language_help")}</span>
          <div className="flex gap-2">
            <Button size="sm" variant={locale === "en" ? "default" : "outline"} onClick={() => setLocale("en")}>English</Button>
            <Button size="sm" variant={locale === "bn" ? "default" : "outline"} onClick={() => setLocale("bn")}>বাংলা</Button>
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

      {isLead ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.admin_roles")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("settings.admin_roles_help")}</p>
            {usersQuery.isLoading ? <LoadingState label={t("common.loading")} /> : null}
            {usersQuery.isError ? <ErrorState title="Could not load users" description="Try again." action={<Button size="sm" variant="outline" onClick={() => void usersQuery.refetch()}>Retry</Button>} /> : null}
            <ul className="space-y-2">
              {usersQuery.data?.map((u) => {
                const value = draftRoles[u.id] ?? u.role
                const dirty = value !== u.role
                const isSelf = u.id === user?.id
                return (
                  <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{u.name}{isSelf ? " (you)" : ""}</p>
                      <p className="truncate text-xs text-muted-foreground">{u.email}</p>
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
                        disabled={!dirty || roleMutation.isPending}
                        onClick={() => roleMutation.mutate({ id: u.id, role: value })}
                      >
                        {roleMutation.isPending ? t("settings.saving") : t("settings.save_role")}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
            {roleMutation.isError ? <p className="text-sm text-destructive" role="alert">{roleMutation.error instanceof Error ? roleMutation.error.message : "Could not update role."}</p> : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
