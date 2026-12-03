import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";
import { Toaster } from "./_components/ui/sonner";
import { TooltipProvider } from "./_components/ui/tooltip";
import QueryProvider from "./_providers/query-provider";
import { ThemeProvider } from "./_providers/theme-provider";
import { MotionProvider } from "./_providers/motion-provider";
import { ACCENT_INIT_SCRIPT } from "@/lib/accent";
import { CookieConsentBanner } from "./_components/cookie-consent-banner";

/* Fonte do design system Fernly. Fonte variável, então todos os pesos usados
   pelo template (400 a 700) vêm de um único arquivo. */
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Bladiq: The complete booking platform for local businesses",
  description:
    "White-label online booking, Stripe payments, team management, and LGPD compliance, everything a modern local business needs, in one multi-tenant SaaS.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Bladiq",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e9ebe9" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e0b" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  return (
    // As variáveis de fonte ficam no <html> (e não no <body>) porque
    // --fy-font-sans é resolvida em :root e precisa enxergar --font-jakarta.
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${jakarta.variable} ${GeistMono.variable} scroll-smooth`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: ACCENT_INIT_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <NextIntlClientProvider>
          <ThemeProvider>
            <QueryProvider>
              <TooltipProvider>
                <MotionProvider>{children}</MotionProvider>
                <Toaster />
                <CookieConsentBanner />
                <Analytics />
              </TooltipProvider>
            </QueryProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
