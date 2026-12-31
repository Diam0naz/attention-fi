import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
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

const PRETEND_WALLET = `(function(){
  var a="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  var pk={toString:function(){return a},toBase58:function(){return a}};
  var no=function(){return Promise.reject(new Error("This test copy cannot sign."))};
  try{localStorage.setItem("af.wallet","phantom")}catch(e){}
  window.phantom={solana:{isPhantom:true,publicKey:pk,connect:function(){return Promise.resolve({publicKey:pk})},disconnect:function(){return Promise.resolve()},signTransaction:no,signAllTransactions:no,signMessage:no}};
})();`;

export const metadata: Metadata = {
  title: "AttentionFi: trade attention on X",
  description:
    "Every account holds a share of the conversation. AttentionFi turns each share into a token you can buy and sell.",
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
        {/* TEST BRANCH ONLY, never merge. A pretend wallet that holds no key and
            refuses to sign, so the screens behind the wallet can be looked at. */}
        <script dangerouslySetInnerHTML={{ __html: PRETEND_WALLET }} />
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
