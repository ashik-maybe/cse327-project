"use client"

import { createContext, useContext, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { authApi, type MeResponse } from "./api"

export type User = NonNullable<MeResponse["user"]>

type AuthState = {
  user: User | null
  isLoading: boolean
  isError: boolean
  refetch: () => void
  refresh: () => Promise<unknown>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["auth", "me"],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const me = await authApi.me()
      if (!me.user) {
        // No valid session. Clear any stale cookie server-side BEFORE
        // consumers redirect to /login: the edge proxy bounces /login ->
        // /dashboard on cookie presence alone, so an invalid-but-present
        // cookie would otherwise loop login <-> dashboard forever.
        // Logout is idempotent and always clears the cookie.
        await authApi.logout().catch(() => undefined)
      }
      return me
    },
  })

  return (
    <AuthContext.Provider
      value={{ user: data?.user ?? null, isLoading, isError, refetch: () => void refetch(), refresh: () => refetch() }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider")
  return ctx
}
