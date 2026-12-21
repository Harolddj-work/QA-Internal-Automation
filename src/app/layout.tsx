import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { ThemeProvider } from "@/shared/components/theme/theme-provider";
import { THEME_INIT_SCRIPT } from "@/shared/components/theme/theme-script";
import { TooltipProvider } from "@/shared/components/ui/tooltip";
import { AuthSessionProvider } from "@/modules/auth/components/auth-context";
import { getPublicAppConfig } from "@/config/env";
import "./globals.css";

const montserrat = localFont({
  src: [
    {
      path: "../../public/fonts/montserrat/Montserrat-Light.otf",
      weight: "300",
      style: "normal",
    },
    {
      path: "../../public/fonts/montserrat/Montserrat-Regular.otf",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../public/fonts/montserrat/Montserrat-Medium.otf",
      weight: "500",
      style: "normal",
    },
    {
      path: "../../public/fonts/montserrat/Montserrat-SemiBold.otf",
      weight: "600",
      style: "normal",
    },
    {
      path: "../../public/fonts/montserrat/Montserrat-Bold.otf",
      weight: "700",
      style: "normal",
    },
    {
      path: "../../public/fonts/montserrat/Montserrat-ExtraBold.otf",
      weight: "800",
      style: "normal",
    },
  ],
  variable: "--font-montserrat",
  display: "swap",
  fallback: [
    "Segoe UI",
    "-apple-system",
    "BlinkMacSystemFont",
    "Roboto",
    "Helvetica Neue",
    "Arial",
    "sans-serif",
  ],
});

const { appName } = getPublicAppConfig();

export const metadata: Metadata = {
  title: {
    default: appName,
    template: `%s | ${appName}`,
  },
  description:
    "QA Automation Workbench for managing test workbooks, reviewing execution history, and preparing Playwright browser UI tests.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#021F29" },
    { media: "(prefers-color-scheme: light)", color: "#F4F8FA" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${montserrat.variable}`}
      data-theme="dark"
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-[var(--bg-midnight)] font-sans text-[var(--text-primary)] antialiased transition-colors duration-150">
        <Script id="paw-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
        <ThemeProvider>
          <AuthSessionProvider>
            <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
          </AuthSessionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
