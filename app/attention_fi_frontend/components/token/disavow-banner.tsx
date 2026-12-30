"use client";

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { Notice } from "@/components/ui/notice";
import { useReadonlyProgram } from "@/lib/solana/use-program";
import { REASON_COPY, fetchDisavowal, type Disavowal } from "@/lib/solana/disavowal";

/**
 * Says a token has been disowned, before anyone tries to buy it.
 *
 * The program refuses the buy either way, but a raw `TokenDisavowed` at the
 * moment of signing is the worst place to learn this — the reader has already
 * decided, typed an amount and reached for their wallet. The flag is a
 * statement about the token, so it belongs beside the token.
 *
 * Deliberately says what still works. A disowned token can be sold and its fees
 * claimed; only buying stops. Someone holding it needs to know they are not
 * trapped, and a bare "this token is flagged" reads like they are.
 */
export function DisavowBanner({ mint }: { mint: string | null }) {
  const readProgram = useReadonlyProgram();
  const [flag, setFlag] = useState<Disavowal | null>(null);

  useEffect(() => {
    if (!mint) return;
    let cancelled = false;
    void (async () => {
      const d = await fetchDisavowal(readProgram, new PublicKey(mint)).catch(() => null);
      if (!cancelled) setFlag(d);
    })();
    return () => {
      cancelled = true;
    };
  }, [readProgram, mint]);

  if (!flag) return null;
  const copy = REASON_COPY[flag.reason];

  return (
    <Notice tone="danger" title={copy.label} className="mb-6">
      <p>{copy.blurb}</p>
      <p className="mt-1.5">
        <b className="font-semibold">Buying is closed. Selling isn’t.</b> If you hold this token you can still sell it,
        and any fees you’ve earned can still be claimed. The flag stops new money going in, it doesn’t lock you inside.
      </p>
    </Notice>
  );
}
