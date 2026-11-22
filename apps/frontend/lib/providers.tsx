"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { AuthProvider, useAuth } from "./auth"
import { SESSION_EXPIRED_EVENT } from "./api"
import { replayPendingCases } from "./offline"

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => {})
    }
  }, [])

  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <LoginReplay />
        <ReplayOnConnect />
        <SessionExpiredRedirect />
        {children}
      </AuthProvider>
    </QueryClientProvider>
  )
}

function LoginReplay() {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const prevUserIdRef = useRef<string | null>(null)

  useEffect(() => {
    const wasLoggedOut = prevUserIdRef.current === null
    prevUserIdRef.current = userId
    if (wasLoggedOut && userId !== null) {
      void replayPendingCases(userId).catch(() => {})
    }
  }, [userId])

  return null
}

function ReplayOnConnect() {
  const { user } = useAuth()
  const userId = user?.id ?? null

  useEffect(() => {
    if (!userId) return
    void replayPendingCases(userId).catch(() => {})
    const onOnline = () => {
      void replayPendingCases(userId).catch(() => {})
    }
    window.addEventListener("online", onOnline)
    return () => window.removeEventListener("online", onOnline)
  }, [userId])

  return null
}

function SessionExpiredRedirect() {
  const router = useRouter()
  const queryClient = useQueryClient()

  useEffect(() => {
    const onExpired = () => {
      queryClient.clear()
      router.replace("/login")
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired)
  }, [router, queryClient])

  return null
}
