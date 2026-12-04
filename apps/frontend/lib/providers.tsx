"use client"

import { useEffect, useState, type ReactNode } from "react"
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
        <ReplayOnConnect />
        <SessionExpiredRedirect />
        {children}
      </AuthProvider>
    </QueryClientProvider>
  )
}

// Single replay trigger: fires on mount/login (userId becoming
// available) and on reconnect. replayPendingCases itself is
// single-flight (in-flight promise + navigator.locks), and the backend
// dedupes by clientId, so overlapping triggers converge safely.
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
