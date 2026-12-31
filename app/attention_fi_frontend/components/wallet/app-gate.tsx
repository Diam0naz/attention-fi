"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { useAppAccess } from "@/components/wallet/use-app-access";
import { isOutOfScopePath } from "@/lib/scope";
import { isGatedPath } from "@/lib/v0-gate";

/**
 * Stands in front of the app's surfaces until a wallet is connected.
 *
 * Deliberately renders in place rather than redirecting home. A redirect throws
 * away where the visitor was trying to go, so connecting drops them on the
 * landing page having forgotten why they came; this way the page they asked for
 * is what appears the moment they connect. It also cannot loop, which a
 * redirect keyed on asynchronously-restored state very much can.
 *
 * Deep links keep working for people who are already connected — the gate only
 * ever sees a decided answer, because it waits for `pending` to clear.
 */
export function AppGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { unlocked, pending } = useAppAccess();
  const [modalOpen, setModalOpen] = useState(false);

  // A switched-off page has nothing behind the wallet, so it says it isn't there.
  if (!isGatedPath(pathname) || isOutOfScopePath(pathname) || unlocked) return <>{children}</>;

  // Nothing is claimed while the session is still being restored: a returning
  // user must never be shown "connect your wallet" over a page they already
  // have access to, however briefly.
  if (pending) {
    return (
      <main className="grid min-h-[60vh] place-items-center px-4">
        <p className="text-dim">Restoring your session…</p>
      </main>
    );
  }

  return (
    <main className="grid min-h-[70vh] items-center px-4 sm:px-[3vw]">
      <div className="max-w-2xl">
        <h1 className="text-[clamp(38px,5.4vw,72px)] font-semibold tracking-[-0.035em]">
          Connect a wallet to see this page.
        </h1>
        <p className="mt-5 max-w-[52ch] text-[18px] text-soft">
          It shows what a wallet holds. The{" "}
          <Link href="/" className="underline decoration-line underline-offset-4 hover:decoration-signal">
            scoreboard
          </Link>{" "}
          doesn’t need one.
        </p>
        <Button variant="go" className="mt-7" onClick={() => setModalOpen(true)}>
          Connect wallet
        </Button>
      </div>
      <WalletConnectModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </main>
  );
}
