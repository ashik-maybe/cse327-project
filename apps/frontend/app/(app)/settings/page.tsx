"use client"

import { useAuth } from "@/lib/auth"
import { ThemeToggle } from "@/components/theme-toggle"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export default function SettingsPage() {
  const { user, isLoading } = useAuth()

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">Your account and display preferences.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p>
            <span className="text-muted-foreground">Name: </span>
            {isLoading ? "Loading…" : (user?.name ?? "Not signed in")}
          </p>
          <p>
            <span className="text-muted-foreground">Email: </span>
            {user?.email ?? "—"}
          </p>
          <p>
            <span className="text-muted-foreground">Role: </span>
            {user?.role === "team_lead" ? "Team Lead" : "Volunteer"}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-4 text-sm">
          <span className="text-muted-foreground">Switch between light and dark theme.</span>
          <ThemeToggle />
        </CardContent>
      </Card>
    </div>
  )
}
