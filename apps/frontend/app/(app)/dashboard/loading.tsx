export default function DashboardLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-live="polite">
      <div className="space-y-2">
        <div className="h-8 w-48 rounded bg-muted" />
        <div className="h-4 w-72 max-w-full rounded bg-muted" />
        <div className="h-3 w-64 max-w-full rounded bg-muted" />
      </div>

      <div className="grid grid-cols-3 gap-2 sm:max-w-xl">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-20 rounded-xl border bg-card" />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 rounded-xl border bg-card" />
        ))}
      </div>

      <div className="h-14 rounded-xl border bg-card" />

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="h-6 w-32 rounded bg-muted" />
          <div className="h-8 w-20 rounded bg-muted" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 rounded-lg border bg-card" />
          ))}
        </div>
      </div>
    </div>
  )
}
