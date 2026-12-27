"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { Megaphone } from "lucide-react";
import { Notice } from "@/components/ui/notice";
import { TxStatus } from "@/components/wallet/tx-status";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useReadonlyProgram } from "@/lib/solana/use-program";
import { explorerTx } from "@/lib/solana/config";
import {
  MAX_CAMPAIGN_DAYS,
  briefHash,
  createCampaign,
  fetchMarketing,
  hashHex,
  isVerified,
  marketingError,
  openMarketingTreasury,
  sweepToTreasury,
  type MarketingState,
} from "@/lib/solana/marketing";
import {
  CampaignRow,
  LAMPORTS_PER_SOL,
  rememberBrief,
  sol,
  useBriefs,
  useNowS,
} from "./campaign-row";
import { useCampaignActions } from "./use-campaign-actions";

const POLL_MS = 15_000;
const MAX_BRIEF = 4_000;

/**
 * A token's marketing treasury: its creator fees, turned into a budget the
 * startup spends on creator campaigns through on-chain escrow.
 *
 * Renders nothing for a viewer with nothing to do here — a token whose creator
 * never opened a treasury, seen by anyone but that creator.
 */
export function MarketingPanel({
  mint,
  symbol,
  creator,
}: {
  mint: string;
  symbol: string;
  /** The curve's creator, from the venue read; null until it resolves. */
  creator: string | null;
}) {
  const { address } = useWallet();
  const readonly = useReadonlyProgram();
  const nowS = useNowS();
  const mintKey = useMemo(() => (mint ? new PublicKey(mint) : null), [mint]);

  const [state, setState] = useState<MarketingState | null>(null);
  const [verified, setVerified] = useState(false);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const { program, busy, setBusy, tx, setTx, run } = useCampaignActions(reload);

  useEffect(() => {
    if (!mintKey) return;
    let cancelled = false;
    const load = () =>
      fetchMarketing(readonly, mintKey)
        .then((s) => {
          if (!cancelled) setState(s);
        })
        .catch(() => undefined);
    void load();
    const poll = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [readonly, mintKey, nonce]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const v = address ? await isVerified(readonly, new PublicKey(address)).catch(() => false) : false;
      if (!cancelled) setVerified(v);
    })();
    return () => {
      cancelled = true;
    };
  }, [readonly, address]);

  const campaigns = useMemo(() => state?.campaigns ?? [], [state]);
  const briefs = useBriefs(useMemo(() => campaigns.map((c) => c.briefHash), [campaigns]));

  const treasury = state?.treasury ?? null;
  const isStartup = address !== null && (treasury ? treasury.startup : creator) === address;

  if (!state || !mintKey) return null;
  if (!treasury && !isStartup) return null;

  /** Send one of the panel's own transactions and narrate it. */
  async function send(title: string, detail: string, done: string, fn: () => Promise<string>) {
    setBusy(true);
    setTx({ state: "pending", title, detail });
    try {
      const sig = await fn();
      setTx({
        state: "confirmed",
        title: done,
        detail,
        signature: `${sig.slice(0, 8)}…`,
        explorerUrl: explorerTx(sig),
      });
      setBusy(false);
      reload();
      return true;
    } catch (e) {
      setTx({ state: "failed", title: `${title} failed`, detail: marketingError(e) });
      setBusy(false);
      return false;
    }
  }

  return (
    <div className="mt-4 rounded-sm border border-white/[0.08] bg-[#0f1620] p-4">
      <div className="flex items-center gap-2">
        <Megaphone className="h-4 w-4 text-signal" />
        <div className="text-[13px] font-bold">Marketing treasury</div>
        {treasury && (
          <Link href="/campaigns" className="ml-auto font-mono text-[10px] text-signal hover:underline">
            All open campaigns →
          </Link>
        )}
      </div>

      {!treasury ? (
        <OpenTreasury
          symbol={symbol}
          verified={verified}
          sweepable={state.sweepable}
          busy={busy || !program}
          onOpen={() =>
            send("Opening treasury", `$${symbol}`, "Treasury open", () =>
              openMarketingTreasury(program!, new PublicKey(address!), mintKey),
            )
          }
        />
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-3 gap-2 font-mono">
            {[
              ["AVAILABLE", treasury.available],
              ["RECEIVED", treasury.totalReceived],
              ["PAID OUT", treasury.totalPaid],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-sm bg-white/[0.03] px-2.5 py-2">
                <dt className="text-[9px] text-[#6B6B6B]">{k as string}</dt>
                <dd className="mt-0.5 text-[12px] font-bold text-[#F5F4F0]">{sol(v as bigint, 3)}</dd>
              </div>
            ))}
          </dl>

          {state.sweepable > 0n && (
            <div className="mt-3 flex items-center gap-3 rounded-sm border border-signal/20 bg-signal/[0.04] px-3 py-2">
              <span className="font-mono text-[10px] text-[#c9d0d8]">
                {sol(state.sweepable)} SOL in fees waiting to move in
              </span>
              <button
                onClick={() =>
                  void send("Sweeping fees", `${sol(state.sweepable)} SOL`, "Fees swept in", () =>
                    sweepToTreasury(program!, mintKey),
                  )
                }
                disabled={busy || !program}
                title={program ? undefined : "Connect a wallet — anyone can sweep"}
                className="ml-auto rounded-sm border border-signal/40 px-2.5 py-1 font-mono text-[9px] font-bold text-signal hover:bg-signal/10 disabled:opacity-40"
              >
                SWEEP
              </button>
            </div>
          )}

          {isStartup && (
            <NewCampaign
              available={treasury.available}
              busy={busy || !program}
              onCreate={async (budget, text, deadline) => {
                const hash = await briefHash(text);
                const hex = hashHex(hash);
                rememberBrief(hex, text);
                // Filed before the transaction, so the brief is readable the
                // moment the campaign exists. An orphan row (if the transaction
                // then fails) is harmless: nothing points at its hash.
                await fetch("/api/campaigns/brief", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ text }),
                }).catch(() => undefined);
                return send("Funding campaign", `${sol(budget)} SOL`, "Campaign live", () =>
                  createCampaign(
                    program!,
                    new PublicKey(address!),
                    mintKey,
                    treasury.campaignCount,
                    budget,
                    hash,
                    deadline,
                  ),
                );
              }}
            />
          )}

          <div className="mt-4">
            <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-[#6B6B6B]">
              Campaigns · {campaigns.length}
            </div>
            {campaigns.length === 0 ? (
              <p className="mt-2 text-[11px] text-[#9aa4af]">
                {isStartup
                  ? "No campaigns yet. Fund one above and verified creators can take it."
                  : "No campaigns yet."}
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                {campaigns.map((c) => (
                  <CampaignRow
                    key={c.address}
                    campaign={c}
                    brief={briefs[c.briefHash]}
                    viewer={address}
                    viewerVerified={verified}
                    nowS={nowS}
                    busy={busy || !program}
                    onAction={(a, camp) => void run(a, camp)}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {tx && (
        <div className="mt-3">
          <TxStatus {...tx} onDismiss={() => setTx(null)} />
        </div>
      )}
    </div>
  );
}

/** The startup's one-way switch, with the consequence stated beside it. */
function OpenTreasury({
  symbol,
  verified,
  sweepable,
  busy,
  onOpen,
}: {
  symbol: string;
  verified: boolean;
  sweepable: bigint;
  busy: boolean;
  onOpen: () => void;
}) {
  const [understood, setUnderstood] = useState(false);
  return (
    <div className="mt-3">
      <p className="text-[11.5px] leading-relaxed text-[#9aa4af]">
        Turn ${symbol}&apos;s creator fees into a marketing budget. You fund campaigns from it,
        verified creators take them, and each budget sits in escrow until you approve the work.
        Holders can see every lamport in and out.
      </p>
      {sweepable > 0n && (
        <p className="mt-2 font-mono text-[10px] text-[#6B6B6B]">
          {sol(sweepable)} SOL of unclaimed fees would go to the treasury, not your wallet.
        </p>
      )}
      <div className="mt-3">
        <Notice tone="danger" title="PERMANENT">
          Once open, this token&apos;s creator fees can only fund campaigns — you can&apos;t claim
          them to a wallet again, and the treasury can&apos;t be closed. That&apos;s what makes the
          budget credible to the people holding ${symbol}.
        </Notice>
      </div>
      {!verified ? (
        <p className="mt-3 font-mono text-[10px] text-[#9aa4af]">
          Opening a treasury needs your verified X handle.{" "}
          <Link href="/launch" className="text-signal hover:underline">
            Verify →
          </Link>
        </p>
      ) : (
        <>
          <label className="mt-3 flex items-start gap-2 text-[11px] text-[#c9d0d8]">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              className="mt-0.5"
            />
            I understand creator fees stop coming to my wallet, permanently.
          </label>
          <button
            onClick={onOpen}
            disabled={!understood || busy}
            className="mt-3 w-full rounded-sm bg-signal py-2 font-mono text-[11px] font-bold text-[#0A0A0A] disabled:opacity-40"
          >
            OPEN MARKETING TREASURY
          </button>
        </>
      )}
    </div>
  );
}

/** The startup's campaign form: budget, deadline, brief. */
function NewCampaign({
  available,
  busy,
  onCreate,
}: {
  available: bigint;
  busy: boolean;
  onCreate: (budget: bigint, brief: string, deadline: number) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [budget, setBudget] = useState("");
  const [days, setDays] = useState("14");
  const [brief, setBrief] = useState("");

  const lamports = BigInt(Math.floor((Number(budget) || 0) * LAMPORTS_PER_SOL));
  const d = Math.floor(Number(days));
  const problem =
    lamports <= 0n
      ? "Set a budget."
      : lamports > available
        ? `The treasury has ${sol(available)} SOL available.`
        : !(d >= 1 && d <= MAX_CAMPAIGN_DAYS)
          ? `Deadline must be 1–${MAX_CAMPAIGN_DAYS} days.`
          : !brief.trim()
            ? "Write the brief: what the creator should make, and how you'll judge it."
            : brief.length > MAX_BRIEF
              ? `Keep the brief under ${MAX_BRIEF} characters.`
              : null;

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        disabled={available === 0n}
        title={available === 0n ? "Sweep fees in first" : undefined}
        className="mt-3 w-full rounded-sm border border-signal/40 py-2 font-mono text-[11px] font-bold text-signal hover:bg-signal/10 disabled:opacity-40"
      >
        + NEW CAMPAIGN
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-sm border border-white/[0.08] bg-[#12181f] p-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="font-mono text-[9px] text-[#6B6B6B]">
          BUDGET (SOL)
          <input
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0.5"
            className="mt-1 w-full rounded-sm border border-white/[0.08] bg-[#0A0A0A] px-2 py-1.5 text-[12px] text-[#F5F4F0] outline-none focus:border-signal/40"
          />
        </label>
        <label className="font-mono text-[9px] text-[#6B6B6B]">
          DEADLINE (DAYS)
          <input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, ""))}
            className="mt-1 w-full rounded-sm border border-white/[0.08] bg-[#0A0A0A] px-2 py-1.5 text-[12px] text-[#F5F4F0] outline-none focus:border-signal/40"
          />
        </label>
      </div>
      <label className="mt-2 block font-mono text-[9px] text-[#6B6B6B]">
        BRIEF
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={4}
          placeholder="e.g. A 60-second video walkthrough of our app, posted on X, tagging us."
          className="mt-1 w-full resize-y rounded-sm border border-white/[0.08] bg-[#0A0A0A] px-2 py-1.5 font-sans text-[12px] text-[#F5F4F0] outline-none focus:border-signal/40"
        />
      </label>
      <p className="mt-1 font-mono text-[9px] text-[#6B6B6B]">
        The brief&apos;s hash goes on-chain, so the terms can&apos;t change after someone takes it.
        Once taken, the budget stays in escrow until you approve or the deadline passes.
      </p>
      {problem && budget && <p className="mt-2 font-mono text-[10px] text-noise">{problem}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={async () => {
            // A minute short of the full span, so a 90-day campaign still fits
            // the program's cap when the cluster clock runs a little ahead.
            const deadline = Math.floor(Date.now() / 1000) + d * 86_400 - 60;
            const ok = await onCreate(lamports, brief, deadline);
            if (ok) {
              setOpen(false);
              setBudget("");
              setBrief("");
            }
          }}
          disabled={busy || problem !== null}
          className="flex-1 rounded-sm bg-signal py-2 font-mono text-[11px] font-bold text-[#0A0A0A] disabled:opacity-40"
        >
          FUND CAMPAIGN
        </button>
        <button
          onClick={() => setOpen(false)}
          className="rounded-sm border border-white/15 px-3 font-mono text-[11px] text-[#9aa4af]"
        >
          CANCEL
        </button>
      </div>
    </div>
  );
}
