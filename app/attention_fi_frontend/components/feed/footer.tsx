"use client";

import Link from "next/link";
import { X_HANDLE, X_URL } from "@/lib/config";
import { Logo } from "@/components/brand/logo";
import { RiskDisclaimer } from "@/components/ui/risk-disclaimer";

/** The long-form disclosure and where to find us. The same on every page. */
export function Footer() {
  return (
    <footer className="grid gap-x-20 gap-y-6 px-4 pt-11 pb-15 text-[14px] text-dim sm:px-[3vw] md:grid-cols-[auto_minmax(0,1fr)]">
      <div>
        <Link href="/" aria-label="AttentionFi home" className="flex text-ink">
          <Logo />
        </Link>
        <p className="mt-3">
          <a
            href={X_URL}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-line underline-offset-4 transition-colors hover:text-ink"
          >
            @{X_HANDLE} on X
          </a>
        </p>
      </div>
      <div className="max-w-[86ch]">
        {/* The full text, not a one-liner: a shorter version here used to be
            the only disclosure anywhere, where nobody read it. */}
        <RiskDisclaimer variant="full" />
        <p className="mt-3">This is experimental software and it hasn’t been audited.</p>
      </div>
    </footer>
  );
}
