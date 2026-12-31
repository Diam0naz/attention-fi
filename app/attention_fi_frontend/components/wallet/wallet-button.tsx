"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LogOut, User } from "lucide-react";
import { V0_GATE } from "@/lib/v0-gate";
import { useWallet } from "@/components/wallet/wallet-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";

/** Connect when signed out; the address with a Portfolio / Disconnect menu when in. */
export function WalletButton({
  menu = "down",
  className,
}: {
  /** Where the menu opens. `rail` opens down on a phone and up in the side rail. */
  menu?: "down" | "up" | "rail";
  className?: string;
}) {
  const { connected, shortAddress, disconnect } = useWallet();
  const [modalOpen, setModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (!connected) {
    return (
      <>
        <Button size="sm" onClick={() => setModalOpen(true)} className={className}>
          <span>
            Connect<span className="max-sm:hidden"> wallet</span>
          </span>
        </Button>
        <WalletConnectModal open={modalOpen} onClose={() => setModalOpen(false)} />
      </>
    );
  }

  return (
    <div className={cn("relative", className)} ref={ref}>
      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        aria-expanded={menuOpen}
        className="py-1 text-[14px] text-dim underline decoration-line underline-offset-4 transition-colors hover:text-ink"
      >
        {shortAddress}
      </button>
      {menuOpen && (
        <div
          className={cn(
            "absolute z-50 w-44 bg-raised py-1.5",
            menu === "down" && "top-full right-0 mt-2",
            menu === "up" && "bottom-full left-0 mb-2",
            menu === "rail" && "top-full right-0 mt-2 lg:top-auto lg:right-auto lg:bottom-full lg:left-0 lg:mb-2",
          )}
        >
          {/* /profile is one of the gated surfaces, so on the public
              deployment this would connect a wallet and then bounce. */}
          {!V0_GATE && (
            <Link
              href="/profile"
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2.5 text-[15px] transition-colors hover:bg-line"
            >
              <User className="size-4 text-dim" /> Portfolio
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              disconnect();
              setMenuOpen(false);
            }}
            className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[15px] transition-colors hover:bg-line"
          >
            <LogOut className="size-4 text-dim" /> Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
