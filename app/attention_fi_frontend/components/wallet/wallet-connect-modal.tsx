"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { WALLETS, useWallet } from "@/components/wallet/wallet-provider";
import { WalletMark, hasMark } from "@/components/wallet/wallet-icons";
import { useScrollLock } from "@/lib/use-scroll-lock";

export function WalletConnectModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { detected, icons, connect } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  useScrollLock(open);

  if (!open) return null;

  async function pick(id: string) {
    setBusy(id);
    const ok = await connect(id);
    setBusy(null);
    if (ok) onClose();
  }

  // Portal to <body>: ancestors with backdrop-filter/transform (e.g. the
  // blurred sticky nav) become containing blocks for position:fixed and
  // would clip the overlay to their own box.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-title"
        className="w-full max-w-[430px] bg-surface p-6.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="connect-title" className="text-[28px] font-semibold">Connect a wallet</h2>
          <button
            aria-label="Close"
            onClick={onClose}
            className="-mt-1 -mr-2 rounded-full p-2 text-dim transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="size-5" />
          </button>
        </div>
        <p className="mt-1.5 text-dim">You need one to trade, launch or see your portfolio.</p>

        <ul className="mt-5">
          {WALLETS.map((w) => {
            const isDetected = detected.has(w.id);
            return (
              <li key={w.id} className="border-t border-line">
                <button
                  onClick={() => pick(w.id)}
                  disabled={busy !== null}
                  className="flex min-h-15 w-full items-center gap-3.5 text-left text-[18px] font-semibold transition-colors hover:text-signal disabled:opacity-60"
                >
                  {/* Prefer the logo the installed wallet publishes about
                      itself; fall back to our own mark, then to an initial. */}
                  {icons[w.id] ? (
                    <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={icons[w.id]} alt="" className="size-full object-contain" />
                    </span>
                  ) : hasMark(w.id) ? (
                    <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full">
                      <WalletMark id={w.id} />
                    </span>
                  ) : (
                    <span
                      className="grid size-8 shrink-0 place-items-center rounded-full text-[14px]"
                      style={{ background: w.brand, color: w.fg }}
                      aria-hidden
                    >
                      {w.name.charAt(0)}
                    </span>
                  )}
                  {w.name}
                  <span className="ml-auto text-[14px] font-normal text-dim">
                    {busy === w.id ? "Connecting…" : isDetected ? "Installed" : "Get it"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-[14px] text-dim">By connecting you accept the Terms of Use.</p>
      </div>
    </div>,
    document.body,
  );
}
