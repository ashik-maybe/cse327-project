"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"

export type Locale = "en" | "bn"

const STORAGE_KEY = "campbridge.locale"

const messages = {
  en: {
    "nav.dashboard": "Dashboard",
    "nav.cases": "Cases",
    "nav.safety": "Safety",
    "nav.map": "Map",
    "nav.settings": "Settings",
    "role.team_lead": "Team Lead",
    "role.volunteer": "Volunteer",
    "action.sign_out": "Sign out",
    "action.signing_in": "Signing in…",
    "action.sign_in": "Sign in",
    "shell.checking_session": "Checking session…",
    "shell.redirecting_sign_in": "Redirecting to sign in…",
    "shell.pending": "pending",
    "shell.offline": "Offline",
    "settings.title": "Settings",
    "settings.subtitle": "Your account and display preferences.",
    "settings.account": "Account",
    "settings.appearance": "Appearance",
    "settings.language": "Language",
    "settings.language_help": "Choose English or Bangla for the interface.",
    "settings.name": "Name",
    "settings.email": "Email",
    "settings.role": "Role",
    "settings.not_signed_in": "Not signed in",
    "settings.theme_help": "Switch between light and dark theme.",
    "settings.admin_roles": "Admin: user roles",
    "settings.admin_roles_help": "Team leads can assign roles. You cannot demote your own account.",
    "settings.save_role": "Save",
    "settings.saving": "Saving…",
    "common.loading": "Loading…",
  },
  bn: {
    "nav.dashboard": "ড্যাশবোর্ড",
    "nav.cases": "কেস",
    "nav.safety": "নিরাপত্তা",
    "nav.map": "মানচিত্র",
    "nav.settings": "সেটিংস",
    "role.team_lead": "টিম লিড",
    "role.volunteer": "স্বেচ্ছাসেবক",
    "action.sign_out": "সাইন আউট",
    "action.signing_in": "সাইন ইন হচ্ছে…",
    "action.sign_in": "সাইন ইন",
    "shell.checking_session": "সেশন যাচাই হচ্ছে…",
    "shell.redirecting_sign_in": "সাইন ইন পাতায় নেওয়া হচ্ছে…",
    "shell.pending": "অপেক্ষমাণ",
    "shell.offline": "অফলাইন",
    "settings.title": "সেটিংস",
    "settings.subtitle": "আপনার অ্যাকাউন্ট ও প্রদর্শন পছন্দ।",
    "settings.account": "অ্যাকাউন্ট",
    "settings.appearance": "চেহারা",
    "settings.language": "ভাষা",
    "settings.language_help": "ইন্টারফেসের জন্য ইংরেজি বা বাংলা বেছে নিন।",
    "settings.name": "নাম",
    "settings.email": "ইমেইল",
    "settings.role": "ভূমিকা",
    "settings.not_signed_in": "সাইন ইন করা নেই",
    "settings.theme_help": "লাইট ও ডার্ক থিম পরিবর্তন করুন।",
    "settings.admin_roles": "অ্যাডমিন: ব্যবহারকারীর ভূমিকা",
    "settings.admin_roles_help": "টিম লিডরা ভূমিকা নির্ধারণ করতে পারেন। আপনি নিজের অ্যাকাউন্ট ডিমোট করতে পারবেন না।",
    "settings.save_role": "সংরক্ষণ",
    "settings.saving": "সংরক্ষণ হচ্ছে…",
    "common.loading": "লোড হচ্ছে…",
  },
} as const

export type MessageKey = keyof typeof messages.en

type I18nContextValue = {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: MessageKey) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (typeof window === "undefined") return "en"
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return stored === "bn" ? "bn" : "en"
  })

  const setLocale = (next: Locale) => {
    setLocaleState(next)
    window.localStorage.setItem(STORAGE_KEY, next)
    document.documentElement.lang = next === "bn" ? "bn" : "en"
  }

  useEffect(() => {
    document.documentElement.lang = locale === "bn" ? "bn" : "en"
  }, [locale])

  const t = (key: MessageKey) => messages[locale][key] ?? messages.en[key]

  return <I18nContext.Provider value={{ locale, setLocale, t }}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider")
  return ctx
}
