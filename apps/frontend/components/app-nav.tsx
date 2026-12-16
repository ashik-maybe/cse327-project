"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  SquaresFour,
  FolderOpen,
  ShieldWarning,
  MapTrifold,
  GearSix,
} from "@phosphor-icons/react"
import { cn } from "@/lib/utils"
import { useI18n, type MessageKey } from "@/lib/i18n"

export const navItems = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: SquaresFour },
  { href: "/cases", labelKey: "nav.cases", icon: FolderOpen },
  { href: "/safety", labelKey: "nav.safety", icon: ShieldWarning },
  { href: "/map", labelKey: "nav.map", icon: MapTrifold },
  { href: "/settings", labelKey: "nav.settings", icon: GearSix },
] as const satisfies ReadonlyArray<{ href: string; labelKey: MessageKey; icon: typeof SquaresFour }>

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function DesktopNav() {
  const pathname = usePathname()
  const { t } = useI18n()
  return (
    <nav aria-label={t("nav.primary_aria")} className="flex flex-col gap-1">
      {navItems.map(({ href, labelKey, icon: Icon }) => {
        const active = isActive(pathname, href)
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            )}
          >
            <Icon className="size-5 shrink-0" aria-hidden />
            {t(labelKey)}
          </Link>
        )
      })}
    </nav>
  )
}

export function MobileNav() {
  const pathname = usePathname()
  const { t } = useI18n()
  return (
    <nav
      aria-label={t("nav.primary_aria")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto flex max-w-lg items-stretch justify-between px-2">
        {navItems.map(({ href, labelKey, icon: Icon }) => {
          const active = isActive(pathname, href)
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-1 rounded-md px-1 py-2 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
                  active ? "text-primary" : "text-muted-foreground"
                )}
              >
                <Icon className="size-5" aria-hidden />
                {t(labelKey)}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
