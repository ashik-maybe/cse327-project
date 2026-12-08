import type { Metadata, Viewport } from "next"
import { cookies } from "next/headers"
import { Geist_Mono, IBM_Plex_Sans, Noto_Sans_Bengali, Source_Sans_3 } from "next/font/google"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { Providers } from "@/lib/providers"
import { I18nProvider } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export const metadata: Metadata = {
  title: "CampBridge",
  description: "CampBridge field coordination app",
  manifest: "/manifest.webmanifest",
}

export const viewport: Viewport = {
  // Light-mode primary token (oklch(0.45 0.13 40) in globals.css :root)
  themeColor: "#8e3510",
}

const sourceSans3Heading = Source_Sans_3({subsets:['latin'],variable:'--font-heading'});

const ibmPlexSans = IBM_Plex_Sans({subsets:['latin'],variable:'--font-sans'})

const fontBengali = Noto_Sans_Bengali({
  subsets: ["bengali"],
  variable: "--font-bengali",
  display: "swap",
})

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const cookieStore = await cookies()
  const cookieLocale = cookieStore.get("campbridge.locale")?.value
  const initialLocale = cookieLocale === "bn" || cookieLocale === "en" ? cookieLocale : undefined

  return (
    <html
      lang={initialLocale ?? "en"}
      suppressHydrationWarning
      className={cn("antialiased", fontMono.variable, "font-sans", ibmPlexSans.variable, sourceSans3Heading.variable, fontBengali.variable)}
    >
      <body>
        {/* Apply the stored locale to <html lang> before first paint so
            screen readers announce Bangla UI with Bangla rules. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var l=localStorage.getItem('campbridge.locale');if(l==='bn'||l==='en'){document.documentElement.lang=l}}catch(e){}})();`,
          }}
        />
        <ThemeProvider>
          <I18nProvider initialLocale={initialLocale}>
            <Providers>{children}</Providers>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
