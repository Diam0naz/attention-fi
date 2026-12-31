"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { Footer } from "@/components/feed/footer";
import { Choice } from "@/components/ui/choice";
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
import { CampaignRow, trim, useBriefs, useNowS } from "./campaign-row";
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
  const [tab, setTab] = useState<"open" | "mine">("open");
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
            : { handle: `${c.mint.slice(0, 6)}…`, href: "/discover" }
        }
      />
    );
  };

  const list = tab === "open" ? takeable : mine;

  return (
    <div>
      <main className="px-4 pt-4 pb-10 lg:px-6.5 lg:pt-6.5">
        <h1 className="max-w-[20ch] text-[clamp(32px,3.6vw,46px)] font-semibold">
          {open === null
            ? "Reading campaigns…"
            : takeable.length === 0
              ? "No campaigns open right now"
              : `${trim(totalOpen)} SOL waiting for creators`}
        </h1>
        <p className="mt-3 max-w-[62ch] text-dim">
          Each budget comes from a token’s trading fees and is already in escrow. Take one, deliver the brief, and the
          startup releases the money to you. If the deadline passes first, it goes back to them.
        </p>
        {connected && !verified && (
          <p className="mt-3 text-dim">
            You’ll need a verified X account to take one.{" "}
            <Link href="/launch" className="text-ink underline decoration-line underline-offset-4 hover:decoration-signal">
              Verify yours
            </Link>
          </p>
        )}

        <div className="mt-6 mb-3.5 flex flex-wrap items-center justify-between gap-3">
          <Choice
            label="Which campaigns"
            options={[
              { value: "open", label: `Open ${takeable.length}` },
              { value: "mine", label: `Yours ${mine.length}` },
            ]}
            value={tab}
            onChange={setTab}
          />
          <RefreshButton onRefresh={reload} />
        </div>

        {tx && (
          <div className="mb-5 max-w-md">
            <TxStatus {...tx} onDismiss={() => setTx(null)} />
          </div>
        )}

        {list.map(row)}
        {open !== null && list.length === 0 && (
          <p className="border-t border-raised py-6 text-dim">
            {tab === "mine"
              ? "You haven’t taken a campaign yet. Open ones are in the other tab."
              : "They show up here as startups fund them."}
          </p>
        )}
      </main>

      <Footer />
      <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}
