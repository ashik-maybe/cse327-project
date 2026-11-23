import Link from "next/link"

export default function OfflinePage() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">You are offline</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        CampBridge could not reach the network. Case changes you queued are stored on this device
        and will sync when the connection returns.
      </p>
      <Link className="text-sm font-medium underline underline-offset-4" href="/">
        Try again
      </Link>
    </main>
  )
}
