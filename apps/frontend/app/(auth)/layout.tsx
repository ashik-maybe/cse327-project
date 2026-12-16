export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center px-4 py-10">
      <main id="main-content" tabIndex={-1} className="w-full max-w-sm">
        {children}
      </main>
    </div>
  )
}
