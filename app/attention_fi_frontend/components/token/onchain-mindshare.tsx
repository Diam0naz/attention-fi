"use client";

import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useProgram, useReadonlyProgram } from "@/lib/solana/use-program";
import { feedEnabledForHandle } from "@/lib/solana/mindshare-feed";
import {
  MAX_STALENESS_SLOTS,
  fetchOnchainMindshare,
  refreshOnchainMindshare,
  type OnchainMindshare,
} from "@/lib/solana/mindshare-oracle";

/**
 * What the *program* thinks this token's mindshare is.
 *
 * Deliberately separate from the mindshare shown everywhere else on the site.
 * That number is read live from the app's own API and refreshes constantly;
 * this one was written on-chain by whoever last paid to crank it, from a
 * Switchboard oracle reading a 24-hour average. They will disagree, and the
 * disagreement is the useful part: the on-chain value is the only one the
 * protocol can act on, and showing them as a single figure would hide whether
 * the chain knows anything at all.
 *
 * Until this shipped, `update_mindshare` had no caller and `MindshareState` had
 * no reader — the oracle wrote to an account nothing consumed.
 */
export function OnchainMindshare({ mint, handle }: { mint: string | null; handle: string }) {
  const readProgram = useReadonlyProgram();
  const signProgram = useProgram();
  const [state, setState] = useState<OnchainMindshare | null>(null);
  const [status, setStatus] = useState<"loading" | "none" | "ready">("loading");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!mint) return;
    const s = await fetchOnchainMindshare(readProgram, new PublicKey(mint)).catch(() => null);
    setState(s);
    setStatus(s ? "ready" : "none");
  }, [readProgram, mint]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!mint) return;
      const s = await fetchOnchainMindshare(readProgram, new PublicKey(mint)).catch(() => null);
      if (cancelled) return;
      setState(s);
      setStatus(s ? "ready" : "none");
    })();
    return () => {
      cancelled = true;
    };
  }, [readProgram, mint]);

  // Nothing honest to say about a token that isn't on-chain.
  if (!mint) return null;

  async function crank() {
    if (!signProgram || !mint) return;
    setBusy(true);
    setErr(null);
    try {
      await refreshOnchainMindshare(signProgram, new PublicKey(mint), handle);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const feedOn = feedEnabledForHandle(handle);

  return (
    <section>
      <h3 className="text-[18px] font-semibold">What Solana has on record</h3>

      {status === "loading" ? (
        <p className="mt-2 text-dim">Reading the chain…</p>
      ) : status === "none" ? (
        <p className="mt-2 max-w-[58ch] text-dim">
          Nothing yet. Anyone can pay to record this token’s share, and the value comes from Switchboard, not from
          whoever records it.
        </p>
      ) : (
        state && (
          <>
            <div className="mt-2 text-[34px] leading-none font-semibold tracking-[-0.02em]">
              {state.percent.toFixed(2)}%
            </div>
            <p
              className="mt-2 text-[14px] text-dim"
              title={
                state.fresh
                  ? "Recent enough that the program would act on it"
                  : `Older than ${MAX_STALENESS_SLOTS} slots, so the program treats it as stale`
              }
            >
              {state.tierName}, {state.fresh ? "up to date" : "out of date"}. Written {state.ageSlots.toLocaleString()}{" "}
              slots ago, at slot {state.updatedSlot.toLocaleString()}.
            </p>
          </>
        )
      )}

      {feedOn ? (
        <Button size="sm" className="mt-3.5" onClick={() => void crank()} disabled={busy || !signProgram}>
          <RefreshCw className={cn(busy && "animate-spin")} />
          {busy ? "Updating…" : status === "none" ? "Record it on Solana" : "Update from the oracle"}
        </Button>
      ) : (
        <p className="mt-3 max-w-[58ch] text-[14px] text-dim">No oracle feed is set up for {handle}, so nothing can write here.</p>
      )}

      {err && <p className="mt-2 text-[14px] text-noise">{err}</p>}
    </section>
  );
}
