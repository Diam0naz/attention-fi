"use client";

import Link from "next/link";
import { APP_NAME, X_HANDLE, X_URL } from "@/lib/config";
import { Logo } from "@/components/brand/logo";
import { RiskDisclaimer } from "@/components/ui/risk-disclaimer";
import { cn } from "@/lib/utils";

/** The long-form disclosure and where to find us. The same on every page.
 *  `wide` is for pages without the side rail, which have wider margins. */
export function Footer({ wide = false }: { wide?: boolean }) {
  return (
    <footer
      className={cn(
        "grid gap-x-20 gap-y-6 px-4 pt-11 pb-15 text-[14px] text-dim md:grid-cols-[auto_minmax(0,1fr)]",
        wide ? "sm:px-[3vw]" : "lg:px-6.5",
      )}
    >
      <div>
        <Link href="/" aria-label={`${APP_NAME} home`} className="flex text-ink">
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
        <p className="mt-1">Formerly AttentionFi</p>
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
