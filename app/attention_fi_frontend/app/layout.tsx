import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { APP_NAME } from "@/lib/config";
import { cn } from "@/lib/utils";
import { AppShell } from "@/components/nav/app-shell";
import { WalletProvider } from "@/components/wallet/wallet-provider";
import { AppGate } from "@/components/wallet/app-gate";
import { QueryProvider } from "@/components/providers/query-provider";

// Archivo, variable on weight and width, self-hosted (SIL OFL, see app/fonts/OFL.txt).
// Local files rather than next/font/google, so neither `next dev` nor a build
// depends on reaching Google.
const archivo = localFont({
  src: "./fonts/Archivo-latin.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  variable: "--font-archivo",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
  fallback: ["Helvetica Neue", "Arial", "sans-serif"],
});

export const metadata: Metadata = {
  title: { default: `${APP_NAME}: does attention move before the price?`, template: `%s | ${APP_NAME}` },
  description:
    "Ten well-known stocks and coins, how many people are looking them up, how far the price has moved, and what happened next.",
  // Belt-and-braces with app/robots.ts: a pre-launch deployment has to be
  // publicly reachable for the oracle, but shouldn't be indexed or previewed.
  robots:
    process.env.NEXT_PUBLIC_ALLOW_INDEXING === "true"
      ? { index: true, follow: true }
      : { index: false, follow: false, nocache: true },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={cn(archivo.variable, "dark h-full antialiased font-sans")}
      suppressHydrationWarning>
      <body className="min-h-full bg-matte text-[16px] text-ink">
        <QueryProvider>
          <WalletProvider>
            <AppShell>
              <AppGate>{children}</AppGate>
            </AppShell>
          </WalletProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
