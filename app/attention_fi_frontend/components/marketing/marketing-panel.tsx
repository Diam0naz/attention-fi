"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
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
 * For a token whose creator never opened a treasury, seen by anyone but that
 * creator, it says so and points at the campaigns that do exist.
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

  if (!state || !mintKey) return <p className="py-6 text-dim">Reading campaigns…</p>;
  if (!treasury && !isStartup) {
    return (
      <p className="max-w-[58ch] py-4 text-dim">
        {symbol}’s creator hasn’t set aside fees for promotion.{" "}
        <Link href="/campaigns" className="text-ink underline decoration-line underline-offset-4 hover:decoration-signal">
          See campaigns from other tokens
        </Link>
      </p>
    );
  }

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
    <div className="pt-3">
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
          <dl className="flex flex-wrap gap-x-9 gap-y-3">
            {[
              ["ready to spend", treasury.available],
              ["received from fees", treasury.totalReceived],
              ["paid to creators", treasury.totalPaid],
            ].map(([k, v]) => (
              <div key={k as string} className="flex flex-col-reverse">
                <dt className="text-[14px] text-dim">{k as string}</dt>
                <dd className="text-[30px] leading-[1.1] font-semibold tracking-[-0.02em]">{sol(v as bigint, 2)} SOL</dd>
              </div>
            ))}
          </dl>

          {state.sweepable > 0n && (
            <div className="mt-4 flex flex-wrap items-center gap-3 bg-surface px-4 py-3">
              <span className="text-soft">
                {sol(state.sweepable)} SOL in fees is waiting to move in
              </span>
              <button
                onClick={() =>
                  void send("Moving fees in", `${sol(state.sweepable)} SOL`, "Fees moved in", () =>
                    sweepToTreasury(program!, mintKey),
                  )
                }
                disabled={busy || !program}
                title={program ? undefined : "Connect a wallet. Anyone can do this"}
                className="ml-auto rounded-full px-2.5 py-1 text-[13px] font-semibold disabled:opacity-40 bg-raised text-ink hover:bg-line"
              >
                Move it in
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
            <h3 className="text-[18px] font-semibold">
              {campaigns.length === 1 ? "1 campaign" : `${campaigns.length} campaigns`}
            </h3>
            {campaigns.length === 0 ? (
              <p className="mt-2 text-[14px] text-soft">
                {isStartup
                  ? "No campaigns yet. Fund one above and verified creators can take it."
                  : "No campaigns yet."}
              </p>
            ) : (
              <div className="mt-2">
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
      <p className="text-[14px] leading-relaxed text-soft">
        Turn ${symbol}&apos;s creator fees into a marketing budget. You fund campaigns from it,
        verified creators take them, and each budget sits in escrow until you approve the work.
        Holders can see every lamport in and out.
      </p>
      {sweepable > 0n && (
        <p className="mt-2 text-[13px] text-dim">
          {sol(sweepable)} SOL of unclaimed fees would go to the treasury, not your wallet.
        </p>
      )}
      <div className="mt-3">
        <Notice tone="danger" title="This is permanent">
          Once open, this token&apos;s creator fees can only fund campaigns. You can&apos;t claim
          them to a wallet again, and the treasury can&apos;t be closed. That&apos;s what makes the
          budget credible to the people holding ${symbol}.
        </Notice>
      </div>
      {!verified ? (
        <p className="mt-3 text-[13px] text-soft">
          Opening a treasury needs your verified X handle.{" "}
          <Link href="/launch" className="text-signal hover:underline">
            Verify it
          </Link>
        </p>
      ) : (
        <>
          <label className="mt-3 flex items-start gap-2 text-[14px] text-soft">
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
            className="mt-3 min-h-[46px] rounded-full bg-signal px-6 text-[16px] font-semibold text-matte disabled:opacity-40"
          >
            Open marketing treasury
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
        title={available === 0n ? "Move fees in first" : undefined}
        className="mt-3 min-h-[46px] rounded-full px-6 text-[16px] font-semibold disabled:opacity-40 bg-raised text-ink hover:bg-line"
      >
        New campaign
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-sm bg-raised p-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[13px] text-dim">
          Budget in SOL
          <input
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0.5"
            className="mt-1 w-full rounded-sm border border-line bg-matte px-2 py-1.5 text-[14px] text-ink outline-none focus:border-signal/40"
          />
        </label>
        <label className="text-[13px] text-dim">
          DEADLINE (DAYS)
          <input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, ""))}
            className="mt-1 w-full rounded-sm border border-line bg-matte px-2 py-1.5 text-[14px] text-ink outline-none focus:border-signal/40"
          />
        </label>
      </div>
      <label className="mt-2 block text-[13px] text-dim">
        Brief
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={4}
          placeholder="e.g. A 60-second video walkthrough of our app, posted on X, tagging us."
          className="mt-1 w-full resize-y rounded-sm border border-line bg-matte px-2 py-1.5 font-sans text-[14px] text-ink outline-none focus:border-signal/40"
        />
      </label>
      <p className="mt-1 text-[13px] text-dim">
        The brief&apos;s hash goes on-chain, so the terms can&apos;t change after someone takes it.
        Once taken, the budget stays in escrow until you approve or the deadline passes.
      </p>
      {problem && budget && <p className="mt-2 text-[13px] text-noise">{problem}</p>}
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
          className="flex-1 rounded-full bg-signal py-2 text-[14px] font-semibold text-matte disabled:opacity-40"
        >
          Fund campaign
        </button>
        <button
          onClick={() => setOpen(false)}
          className="rounded-sm border border-line px-3 text-[14px] text-soft"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
