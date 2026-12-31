"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { NotificationsBell } from "@/components/notifications/notifications-bell";
import { WaitlistButton } from "@/components/waitlist/waitlist-button";
import { WalletButton } from "@/components/wallet/wallet-button";
import { useAppAccess } from "@/components/wallet/use-app-access";
import { buttonVariants } from "@/components/ui/button";
import { refreshSolUsd, solUsdIsLive, useSolUsd } from "@/lib/solana/sol-usd";
import { syncRegistry } from "@/lib/solana/registry";
import { useSolBalance } from "@/lib/solana/use-sol-balance";
import { SCOPE } from "@/lib/scope";
import { cn } from "@/lib/utils";

// NFTs and Campaigns are listed only while in scope (lib/scope.ts); their routes 404 otherwise.
// `wide` keeps a link off the phone's bottom bar: the terminal needs a bigger screen.
const LINKS: readonly { label: string; href: string; also?: string; wide?: boolean }[] = [
  { label: "Market", href: "/discover", also: "/token" },
  { label: "Scoreboard", href: "/scoreboard" },
  { label: "Terminal", href: "/terminal", wide: true },
  { label: "Launch", href: "/launch" },
  ...(SCOPE.marketing ? [{ label: "Campaigns", href: "/campaigns" }] : []),
  ...(SCOPE.nft ? [{ label: "NFTs", href: "/nft" }] : []),
  { label: "Portfolio", href: "/profile" },
];

const under = (pathname: string, href?: string) =>
  href !== undefined && (pathname === href || pathname.startsWith(`${href}/`));

/**
 * The frame around every page.
 *
 * With a wallet connected the app gets a side rail on wide screens and a bar
 * along the bottom on a phone. Without one, and always on the landing page,
 * there is only a top bar: the app's own screens aren't advertised to someone
 * the gate would turn away.
 *
 * `children` stays at the same place in the tree in both cases, so connecting
 * a wallet doesn't remount the page underneath.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { unlocked } = useAppAccess();
  const inApp = unlocked && pathname !== "/";
  // The terminal brings its own dense bar and needs the width, so the rail
  // joins it only where there's room for both.
  const terminal = under(pathname, "/terminal");

  // Keep the app-wide SOL/USD display rate fresh. The rate is display-only.
  useEffect(() => {
    void refreshSolUsd();
    // Tokens launched on another device or by another user live only in the
    // server registry; without this they can't be found or traded here.
    void syncRegistry();
    const id = setInterval(() => {
      void refreshSolUsd();
      void syncRegistry(true);
    }, 5 * 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div
      className={cn(
        inApp &&
          (terminal
            ? "min-[1500px]:grid min-[1500px]:grid-cols-[212px_minmax(0,1fr)]"
            : "lg:grid lg:grid-cols-[212px_minmax(0,1fr)]"),
      )}
    >
      {inApp ? <Rail pathname={pathname} terminal={terminal} /> : !terminal && <TopBar pathname={pathname} />}
      <div className={cn("min-w-0", inApp && !terminal && "pb-20 lg:pb-0")}>{children}</div>
    </div>
  );
}

function Rail({ pathname, terminal }: { pathname: string; terminal: boolean }) {
  const sol = useSolBalance();
  const solUsd = useSolUsd();
  return (
    <aside
      className={cn(
        "flex items-center gap-4 px-4 py-3.5",
        terminal
          ? "hidden min-[1500px]:sticky min-[1500px]:top-0 min-[1500px]:flex min-[1500px]:h-screen min-[1500px]:flex-col min-[1500px]:items-start min-[1500px]:py-6.5 min-[1500px]:pr-0 min-[1500px]:pl-6.5"
          : "lg:sticky lg:top-0 lg:h-screen lg:flex-col lg:items-start lg:self-start lg:py-6.5 lg:pr-0 lg:pl-6.5",
      )}
    >
      <Link href="/" aria-label="AttentionFi home" className="flex">
        <Logo />
      </Link>

      <nav
        aria-label="Main"
        className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:bg-black max-lg:px-3.5 max-lg:pt-1.5 max-lg:pb-[calc(6px+env(safe-area-inset-bottom))] lg:mt-10"
      >
        <ul className="flex justify-between lg:flex-col lg:gap-1">
          {LINKS.map((l) => {
            const active = under(pathname, l.href) || under(pathname, l.also);
            return (
              <li key={l.href} className={l.wide ? "max-lg:hidden" : undefined}>
                <Link
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-[46px] items-center gap-1.5 text-[14px] font-semibold font-stretch-[86%] transition-colors lg:min-h-0 lg:gap-2.5 lg:py-1.5 lg:text-[20px] lg:font-medium lg:tracking-[-0.01em] lg:font-stretch-[108%]",
                    active ? "text-ink" : "text-dim hover:text-ink",
                  )}
                >
                  {active && <span aria-hidden className="size-[7px] rounded-full bg-signal lg:size-[9px]" />}
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="ml-auto flex items-center gap-4 text-[14px] lg:mt-auto lg:ml-0 lg:flex-col lg:items-start lg:gap-2">
        <NotificationsBell />
        <span className="font-semibold max-sm:hidden">{sol === null ? "… SOL" : `${sol.toFixed(2)} SOL`}</span>
        <span className="text-dim max-lg:hidden">{solUsdIsLive() ? `1 SOL is $${solUsd.toFixed(2)}` : "SOL price…"}</span>
        <WalletButton menu={terminal ? "up" : "rail"} />
      </div>
    </aside>
  );
}

function TopBar({ pathname }: { pathname: string }) {
  const { unlocked } = useAppAccess();
  const landing = pathname === "/";
  // The scoreboard is the one app page open without a wallet, so the logo
  // lines up with an app page's edge there instead of the landing page's.
  const appEdge = under(pathname, "/scoreboard");
  return (
    <header className={cn("flex items-center gap-6 px-4 py-4", appEdge ? "lg:px-6.5" : "sm:px-[3vw]")}>
      <Link href="/" aria-label="AttentionFi home" className="flex">
        <Logo />
      </Link>
      {landing && (
        <nav aria-label="On this page" className="flex gap-6 text-dim max-md:hidden">
          <Link href="/#thesis" className="transition-colors hover:text-ink">How it works</Link>
          <Link href="/#mechanism" className="transition-colors hover:text-ink">Fees</Link>
        </nav>
      )}
      <div className="ml-auto flex items-center gap-2">
        {landing && !unlocked && <WaitlistButton />}
        {unlocked && (
          <Link href="/discover" className={buttonVariants({ variant: "go", size: "sm" })}>
            Open the market
          </Link>
        )}
        <WalletButton />
      </div>
    </header>
  );
}
