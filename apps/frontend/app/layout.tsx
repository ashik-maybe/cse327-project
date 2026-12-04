import type { Metadata, Viewport } from "next"
import { Geist_Mono, IBM_Plex_Sans, Source_Sans_3 } from "next/font/google"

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
  themeColor: "#0f766e",
}

const sourceSans3Heading = Source_Sans_3({subsets:['latin'],variable:'--font-heading'});

const ibmPlexSans = IBM_Plex_Sans({subsets:['latin'],variable:'--font-sans'})

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("antialiased", fontMono.variable, "font-sans", ibmPlexSans.variable, sourceSans3Heading.variable)}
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
          <I18nProvider>
            <Providers>{children}</Providers>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
