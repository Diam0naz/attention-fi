"use client";

import { useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { Bar, BarChart, XAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Rolling } from "@/components/ui/figure";
import { Notice } from "@/components/ui/notice";
import { TxStatus, type TxState } from "@/components/wallet/tx-status";
import { useProgram } from "@/lib/solana/use-program";
import { dayLabel, useDailyActivity } from "@/lib/use-daily-activity";
import { SCOPE } from "@/lib/scope";
import { explorerTx } from "@/lib/solana/config";
import { claimAllCreatorFees, type CreatorFeeClaim } from "@/lib/solana/creator-fees";

const LAMPORTS_PER_SOL = 1_000_000_000;

const sol = (lamports: bigint) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(4);

/**
 * Withdraw the fees a creator's tokens have earned them.
 *
 * This exists because the figure was already on screen. The profile has shown a
 * claimable total since the on-chain reads landed, computed from each
 * curve's `creator_fees` — a real balance, set aside by the program on every
 * trade — while `claim_creator_fee` had no caller anywhere in the app. Showing
 * someone a balance with no way to take it is worse than not showing it.
 *
 * Claiming is per-curve, not per-wallet, so the total is broken out by token
 * and the sweep is a batch of instructions rather than one call.
 */
export function CreatorFeesPanel({
  claims,
  totalLamports,
  verified,
  loaded,
  created,
  onClaimed,
}: {
  claims: CreatorFeeClaim[];
  totalLamports: bigint;
  /** Whether the wallet holds a Verification PDA — the program requires one. */
  verified: boolean;
  loaded: boolean;
  /** Tokens this wallet launched, for the daily chart. */
  created: { handle: string; mint: string }[];
  /** Re-read balances after a claim lands. */
  onClaimed: () => void;
}) {
  const program = useProgram();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [tx, setTx] = useState<{
    state: TxState;
    title: string;
    detail: string;
    signature?: string;
    explorerUrl?: string;
  } | null>(null);

  async function claim(subset: CreatorFeeClaim[]) {
    if (!program) return;
    const creator = program.provider.publicKey;
    if (!creator) return;

    setBusy(true);
    setTx({
      state: "pending",
      title: subset.length === 1 ? `Claiming from ${subset[0]!.handle}` : `Claiming from ${subset.length} tokens`,
      detail: `${sol(subset.reduce((s, c) => s + c.lamports, 0n))} SOL`,
    });

    const { signatures, claimed, error } = await claimAllCreatorFees(
      program,
      new PublicKey(creator),
      subset,
      (done, total) => setProgress({ done, total }),
    );
    const last = signatures.at(-1);

    if (error && claimed === 0) {
      setTx({
        state: "failed",
        title: "The claim didn’t go through",
        detail: readableError(error),
      });
    } else if (error) {
      // Some batches landed. Reporting this as a plain failure would tell the
      // creator nothing arrived when in fact some of it did, and they'd retry
      // the whole sweep expecting the full amount.
      setTx({
        state: "failed",
        title: `Claimed ${claimed} of ${subset.length}`,
        detail: `${readableError(error)} The rest can still be claimed.`,
        signature: last ? `${last.slice(0, 8)}…` : undefined,
        explorerUrl: last ? explorerTx(last) : undefined,
      });
    } else {
      setTx({
        state: "confirmed",
        title: `Claimed ${sol(subset.reduce((s, c) => s + c.lamports, 0n))} SOL`,
        detail: subset.length === 1 ? `From ${subset[0]!.handle}` : `From ${subset.length} tokens`,
        signature: last ? `${last.slice(0, 8)}…` : undefined,
        explorerUrl: last ? explorerTx(last) : undefined,
      });
    }

    setBusy(false);
    setProgress(null);
    onClaimed();
  }

  return (
    <section className="mt-9 grid items-end gap-x-11 gap-y-6 bg-surface p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:px-6">
      <div>
        <h2 className="text-[34px] leading-[1.1] font-semibold tracking-[-0.02em]">
          {loaded ? <Rolling value={Number(totalLamports) / LAMPORTS_PER_SOL} decimals={4} suffix=" SOL" /> : "Reading…"}
        </h2>
        <p className="mt-1 text-dim">
          {!loaded
            ? "Creator fees"
            : claims.length === 0
              ? "No creator fees to claim. New ones show up as people trade your tokens."
              : `Creator fees ready to claim from ${claims.length === 1 ? claims[0]!.handle : `${claims.length} tokens`}`}
        </p>
        {verified && claims.length > 0 && (
          <Button variant="go" className="mt-4.5" onClick={() => void claim(claims)} disabled={busy || !program}>
            {busy
              ? progress && progress.total > 1
                ? `Claiming ${progress.done} of ${progress.total}…`
                : "Claiming…"
              : claims.length === 1
                ? "Claim"
                : "Claim all"}
          </Button>
        )}
      </div>

      <FeeChart tokens={created} />

      {!verified && claims.length > 0 && (
        <Notice tone="caution" title="Verify your X account to claim" className="md:col-span-2">
          Creator fees go to the verified owner of the account, not to whichever wallet launched the token. Nothing is
          lost by doing it later: the balance keeps growing.{" "}
          {SCOPE.tokens ? (
            <Link href="/launch" className="font-semibold underline underline-offset-4">
              Verify now
            </Link>
          ) : (
            "Verifying is paused for now, along with new launches."
          )}
        </Notice>
      )}

      {claims.length > 1 && (
        <ul className="md:col-span-2">
          {claims.map((c) => (
            <li key={c.mint} className="flex flex-wrap items-center gap-3 border-t border-line py-2.5">
              <Link href={`/token/${c.handle}`} className="font-semibold hover:underline">
                {c.handle}
              </Link>
              <span className="ml-auto">{sol(c.lamports)} SOL</span>
              {verified && (
                <Button size="sm" onClick={() => void claim([c])} disabled={busy || !program}>
                  Claim
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {tx && (
        <div className="max-w-md md:col-span-2">
          <TxStatus {...tx} onDismiss={() => setTx(null)} />
        </div>
      )}
    </section>
  );
}

const SHADES = ["var(--ink)", "#8c8c88", "#5a5a57", "#3a3a3a"];

/** What traders paid in fees on each of the wallet's tokens, day by day. */
function FeeChart({ tokens }: { tokens: { handle: string; mint: string }[] }) {
  const { data, failed } = useDailyActivity(
    tokens.map((t) => t.mint),
    14,
  );
  if (tokens.length === 0) return null;
  if (!data || !data.indexed) {
    return (
      <p className="text-[14px] text-dim">
        {failed
          ? "The daily chart didn’t load."
          : data
            ? "Trade history isn’t recorded on this deployment, so there’s no daily chart."
            : "Reading the last 14 days…"}
      </p>
    );
  }

  const total = (mint: string) => data.rows.reduce((n, r) => (r.mint === mint ? n + r.feeSol : n), 0);
  const earning = tokens
    .filter((t) => total(t.mint) > 0)
    .sort((a, b) => total(b.mint) - total(a.mint))
    .slice(0, SHADES.length);
  if (earning.length === 0) return <p className="text-[14px] text-dim">Nobody traded your tokens in the last 14 days.</p>;

  // Keyed by position, since a handle isn't always a valid CSS variable name.
  const config = Object.fromEntries(
    earning.map((t, i) => [`t${i}`, { label: t.handle, color: SHADES[i]! }]),
  ) satisfies ChartConfig;
  const days = data.days.map((day) => ({
    day: dayLabel(day),
    ...Object.fromEntries(
      earning.map((t, i) => [`t${i}`, data.rows.find((r) => r.mint === t.mint && r.day === day)?.feeSol ?? 0]),
    ),
  }));

  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-[14px] text-dim">
        Fees traders paid each day. Half goes to the creator side.
      </figcaption>
      <ChartContainer config={config} className="aspect-auto h-[140px] w-full">
        <BarChart accessibilityLayer data={days} barCategoryGap="14%" margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
            ticks={[days[0]!.day, days[days.length - 1]!.day]}
          />
          <ChartTooltip
            cursor={{ fill: "var(--raised)" }}
            content={
              <ChartTooltipContent
                formatter={(value, name) => (
                  <span className="flex w-full justify-between gap-5">
                    <span className="text-dim">{config[String(name)]?.label}</span>
                    <b className="font-semibold">{Number(value).toFixed(4)} SOL</b>
                  </span>
                )}
              />
            }
          />
          {earning.map((t, i) => (
            <Bar key={t.mint} dataKey={`t${i}`} stackId="fees" fill={`var(--color-t${i})`} isAnimationActive={false} />
          ))}
        </BarChart>
      </ChartContainer>
    </figure>
  );
}

/**
 * Turn the program's errors into something a creator can act on.
 *
 * `NoCreatorFees` is the one worth translating: it means the balance moved
 * between the read and the click — almost always because the claim already
 * landed — and the raw name reads like a bug.
 */
function readableError(e: Error): string {
  const msg = e.message;
  if (msg.includes("NoCreatorFees")) return "Already claimed. There was nothing left when it arrived.";
  if (msg.includes("AccountNotInitialized")) return "Your handle isn't verified yet.";
  return msg.length > 120 ? `${msg.slice(0, 117)}…` : msg;
}
