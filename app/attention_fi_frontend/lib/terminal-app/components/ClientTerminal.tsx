"use client";

import { useCallback, useSyncExternalStore } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The terminal is a fully client-side surface: charts, websockets and
 * localStorage-persisted stores have no meaningful server render. Skipping SSR
 * avoids hydration mismatches with persisted state.
 */
const Terminal = dynamic(() => import("./Terminal").then((m) => m.Terminal), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center bg-canvas">
      <div className="text-dim">Loading terminal…</div>
    </div>
  ),
});

// The terminal's layout assumes a wide viewport — multi-pane charts, a right
// rail and a watchlist that can't collapse into a phone without a redesign.
const MIN_WIDTH_PX = 1024;
const QUERY = `(min-width: ${MIN_WIDTH_PX}px)`;

/**
 * Viewport check via useSyncExternalStore rather than an effect, so there's no
 * committed render on the wrong surface. Assumes desktop on the server: the
 * terminal is ssr:false, so the server only ever emits the loading shell.
 */
function useIsDesktop(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const mq = window.matchMedia(QUERY);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => true,
  );
}

function DesktopOnlyNotice() {
  return (
    <main className="grid min-h-screen content-center px-4">
      <h1 className="max-w-[14ch] text-[clamp(34px,9vw,56px)] font-semibold tracking-[-0.03em]">
        The terminal needs a bigger screen.
      </h1>
      <p className="mt-4 max-w-[48ch] text-soft">
        It keeps several charts, an order book and a watchlist side by side, and that doesn’t fit on a phone. Open this
        page on a computer. Everything else works here.
      </p>
      <Link href="/discover" className={cn(buttonVariants({ variant: "go" }), "mt-6 w-fit")}>
        Open the market
      </Link>
    </main>
  );
}

export function ClientTerminal({ initialSymbol }: { initialSymbol?: string }) {
  const isDesktop = useIsDesktop();
  // Not merely hidden with CSS: the terminal is heavy, and mounting it on a
  // phone would pay the chart/websocket cost for a surface nobody can use.
  if (!isDesktop) return <DesktopOnlyNotice />;
  return <Terminal {...(initialSymbol !== undefined ? { initialSymbol } : {})} />;
}
