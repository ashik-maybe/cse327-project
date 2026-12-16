"use client"

import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"

type ErrorSummaryError = {
  id: string
  message: string
}

type ErrorSummaryProps = {
  title: string
  errors: ErrorSummaryError[]
  focusKey: number
  className?: string
}

export function ErrorSummary({ title, errors, focusKey, className }: ErrorSummaryProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const lastFocusKeyRef = useRef(0)

  // Focus only on a NEW submit attempt (focusKey change), not whenever the
  // error list changes while the user is fixing fields.
  useEffect(() => {
    if (focusKey !== lastFocusKeyRef.current && errors.length > 0) {
      lastFocusKeyRef.current = focusKey
      ref.current?.focus({ preventScroll: false })
    }
  }, [focusKey, errors])

  if (errors.length === 0) return null

  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className={cn(
        "rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <p className="font-medium">{title}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {errors.map((error) => (
          <li key={`${error.id}-${error.message}`}>
            <a
              href={`#${error.id}`}
              className="underline underline-offset-2 hover:no-underline"
              onClick={(event) => {
                event.preventDefault()
                const target = document.getElementById(error.id)
                if (!target) return
                target.scrollIntoView({ block: "center" })
                if (target instanceof HTMLElement) {
                  target.focus({ preventScroll: true })
                }
              }}
            >
              {error.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
