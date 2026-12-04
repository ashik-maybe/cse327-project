import { cn } from "cn"
import { SpinnerIcon } from "@phosphor-icons/react"

function Spinner({ className, "aria-label": ariaLabel = "Loading", ...props }: React.ComponentProps<"svg">) {
  return (
    <SpinnerIcon data-slot="spinner" role="status" aria-label={ariaLabel} className={cn("size-4 animate-spin", className)} {...props} />
  )
}

export { Spinner }
