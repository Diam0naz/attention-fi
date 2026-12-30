"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { ArrowLeft } from "lucide-react";
import { Footer } from "@/components/feed/footer";
import { RefreshButton } from "@/components/ui/refresh-button";
import { TxStatus } from "@/components/wallet/tx-status";
import { useWallet } from "@/components/wallet/wallet-provider";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { useTokenIndex } from "@/lib/token-index";
import { staticHandleForMint } from "@/lib/solana/static-registry";
import { useReadonlyProgram } from "@/lib/solana/use-program";
import {
  fetchCampaignsForCreator,
  fetchOpenCampaigns,
  isVerified,
  type CampaignView,
} from "@/lib/solana/marketing";
import { CampaignRow, sol, useBriefs, useNowS } from "./campaign-row";
import { useCampaignActions } from "./use-campaign-actions";

/**
 * Where creators find paid work: every open campaign on the platform, plus the
 * ones the connected wallet has taken.
 *
 * Read straight from the program — campaigns are accounts, filtered by their
 * state byte — so nothing here depends on an indexer being caught up.
 */
export function CampaignBoard() {
  const { address, connected } = useWallet();
  const readonly = useReadonlyProgram();
  const nowS = useNowS();
  const { tokens } = useTokenIndex();

  const [open, setOpen] = useState<CampaignView[] | null>(null);
  const [mine, setMine] = useState<CampaignView[]>([]);
  const [verified, setVerified] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const { busy, tx, setTx, run } = useCampaignActions(reload);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const me = address ? new PublicKey(address) : null;
      const [o, m, v] = await Promise.all([
        fetchOpenCampaigns(readonly).catch(() => []),
        me ? fetchCampaignsForCreator(readonly, me).catch(() => []) : [],
        me ? isVerified(readonly, me).catch(() => false) : false,
      ]);
      if (cancelled) return;
      setOpen(o);
      setMine(m);
      setVerified(v);
    })();
    return () => {
      cancelled = true;
    };
  }, [readonly, address, nonce]);

  const handleFor = useCallback(
    (mint: string) =>
      tokens.find((t) => t.mint === mint)?.handle ?? staticHandleForMint(mint) ?? null,
    [tokens],
  );

  // Open campaigns past their deadline are left off: nobody can take them, and
  // the startup (or anyone) refunds them from the token's treasury panel.
  const takeable = useMemo(() => (open ?? []).filter((c) => c.deadline > nowS), [open, nowS]);
  const all = useMemo(() => [...(open ?? []), ...mine], [open, mine]);
  const briefs = useBriefs(useMemo(() => all.map((c) => c.briefHash), [all]));
  const totalOpen = takeable.reduce((s, c) => s + c.budget, 0n);

  const row = (c: CampaignView) => {
    const handle = handleFor(c.mint);
    return (
      <CampaignRow
        key={c.address}
        campaign={c}
        brief={briefs[c.briefHash]}
        viewer={address}
        viewerVerified={verified}
        nowS={nowS}
        busy={busy}
        onAction={(a, camp) => (connected ? void run(a, camp) : setWalletOpen(true))}
        tokenLabel={
          handle
            ? { handle, href: `/token/${handle}` }
            : { handle: `${c.mint.slice(0, 6)}…`, href: "#" }
        }
      />
    );
  };

  return (
    <div className="flex min-h-screen flex-col">
      <nav className="flex items-center gap-4 border-b border-white/[0.08] px-5 py-3">
        <Link href="/" className="inline-flex items-center gap-1.5 text-[#6B6B6B] hover:text-[#F5F4F0]">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="font-mono text-[11px]">Feed</span>
        </Link>
        <span className="text-[#4b5563]">/</span>
        <span className="font-mono text-[12px]">Campaigns</span>
        <div className="ml-auto">
          <RefreshButton onRefresh={reload} />
        </div>
      </nav>

      <div className="mx-auto w-full max-w-3xl flex-1 px-5 py-7">
        <h1 className="text-[20px] font-bold">Paid campaigns</h1>
        <p className="mt-1.5 max-w-xl text-[12px] leading-relaxed text-[#9aa4af]">
          Startups fund these from their token&apos;s trading fees. Each budget is already in
          on-chain escrow: take one with a verified X handle, deliver the brief, and the startup
          releases it to you. If the deadline passes first, it goes back to their treasury.
        </p>
        <div className="mt-3 font-mono text-[11px] text-[#6B6B6B]">
          {open === null
            ? "Reading campaigns…"
            : `${takeable.length} open · ${sol(totalOpen, 3)} SOL in escrow`}
        </div>

        {connected && !verified && (
          <p className="mt-3 font-mono text-[10px] text-[#9aa4af]">
            You&apos;ll need a verified X handle to take one.{" "}
            <Link href="/launch" className="text-signal hover:underline">
              Verify →
            </Link>
          </p>
        )}

        {tx && (
          <div className="mt-4">
            <TxStatus {...tx} onDismiss={() => setTx(null)} />
          </div>
        )}

        {mine.length > 0 && (
          <section className="mt-6">
            <h2 className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#6B6B6B]">
              Yours · {mine.length}
            </h2>
            <div className="mt-2 flex flex-col gap-2">{mine.map(row)}</div>
          </section>
        )}

        <section className="mt-6">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#6B6B6B]">
            Open · {takeable.length}
          </h2>
          {open !== null && takeable.length === 0 ? (
            <p className="mt-2 text-[12px] text-[#9aa4af]">
              No open campaigns right now. They appear here as startups fund them.
            </p>
          ) : (
            <div className="mt-2 flex flex-col gap-2">{takeable.map(row)}</div>
          )}
        </section>
      </div>

      <Footer />
      <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}
