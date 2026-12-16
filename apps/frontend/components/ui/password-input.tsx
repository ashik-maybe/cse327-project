"use client"

import * as React from "react"
import { Eye, EyeSlash } from "@phosphor-icons/react"
import { cn } from "cn"
import { useI18n } from "@/lib/i18n"
import { Input } from "@/components/ui/input"

type PasswordInputProps = Omit<React.ComponentProps<typeof Input>, "type"> & {
  showLabel?: string
  hideLabel?: string
}

function PasswordInput({ className, showLabel, hideLabel, ...props }: PasswordInputProps) {
  const { t } = useI18n()
  const [visible, setVisible] = React.useState(false)

  const label = visible ? (hideLabel ?? t("auth.hide_password")) : (showLabel ?? t("auth.show_password"))

  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? "text" : "password"}
        className={cn("pr-10", className)}
      />
      <button
        type="button"
        aria-pressed={visible}
        aria-label={label}
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 right-1 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none"
        disabled={props.disabled}
      >
        {visible ? <EyeSlash className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  )
}

export { PasswordInput }
