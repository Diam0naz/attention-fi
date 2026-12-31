"use client";

import Link from "next/link";
import { Notice } from "@/components/ui/notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { OrderCurve } from "@/components/token/order-curve";
import { TxStatus, type TxState } from "@/components/wallet/tx-status";
import { explorerTx } from "@/lib/solana/config";
import { LAMPORTS_PER_SOL } from "@/lib/solana/curve";
import { venueSpot, type GraduationOutlook, type Venue } from "@/lib/solana/venue";
import { shortKey, signed } from "@/lib/format";
import { SCOPE } from "@/lib/scope";
import { cn } from "@/lib/utils";

export type Side = "buy" | "sell";

/** What an order would leave the price at, as a change in percent. */
function priceMove(venue: Venue, side: Side, amount: number, decimals: number, feeBps: number): number {
  if (amount <= 0 || venue.kind === "stranded") return 0;
  const [sol, tokens] =
    venue.kind === "pool"
      ? [venue.pool.solReserves, venue.pool.tokenReserves]
      : [venue.curve.virtualSolReserves, venue.curve.virtualTokenReserves];
  const x = Number(sol) / LAMPORTS_PER_SOL;
  const y = Number(tokens) / 10 ** decimals;
  if (x <= 0 || y <= 0) return 0;
  const k = x * y;
  const y1 = side === "buy" ? k / (x + amount * (1 - feeBps / 10_000)) : y + amount;
  return ((k / y1 / y1) / (x / y) - 1) * 100;
}

export function Ticket({
  symbol,
  handle,
  launched,
  venue,
  venueLoaded,
  decimals,
  feeBps,
  outlook,
  wouldGraduate,
  side,
  onSide,
  amount,
  onAmount,
  balance,
  balanceLoading,
  receive,
  connected,
  tx,
  txSig,
  txErr,
  onDismissTx,
  onSubmit,
  onMigrate,
}: {
  symbol: string;
  handle: string;
  /** False for an account nobody has launched a token for. */
  launched: boolean;
  venue: Venue | null;
  /** False until the venue has been looked up once. */
  venueLoaded: boolean;
  decimals: number;
  feeBps: number;
  outlook: GraduationOutlook | null;
  wouldGraduate: boolean;
  side: Side;
  onSide: (s: Side) => void;
  amount: string;
  onAmount: (v: string) => void;
  /** In what the order spends: SOL for a buy, tokens for a sell. */
  balance: number;
  balanceLoading: boolean;
  receive: number;
  connected: boolean;
  tx: TxState | null;
  txSig: string | null;
  txErr: string | null;
  onDismissTx: () => void;
  onSubmit: () => void;
  onMigrate: () => void;
}) {
  const buying = side === "buy";
  const unit = buying ? "SOL" : symbol;
  const spend = parseFloat(amount) || 0;
  const stranded = venue?.kind === "stranded";
  const short = connected && !balanceLoading && spend > balance;
  const move = venue ? priceMove(venue, side, spend, decimals, feeBps) : 0;

  if (!launched) {
    return (
      <div className="bg-surface p-5">
        <h2 className="text-[20px] font-semibold">No token yet</h2>
        <p className="mt-2 text-soft">
          Nobody has launched a token for {handle}, so there’s nothing to buy or sell.{" "}
          {SCOPE.tokens ? "Only the owner of the account can launch it." : "New launches are paused."}
        </p>
        {SCOPE.tokens && (
          <Link href="/launch" className={cn(buttonVariants({ variant: "go", size: "lg" }), "mt-5 w-full")}>
            Launch it if it’s yours
          </Link>
        )}
      </div>
    );
  }

  const curve = venue?.kind === "curve" ? venue.curve : null;
  const raised = curve ? Number(curve.realSolReserves) / LAMPORTS_PER_SOL : 0;
  const openedAt = curve ? Number(curve.virtualSolReserves) / LAMPORTS_PER_SOL - raised : 0;

  return (
    <form
      className="bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {/* A token that has completed but not migrated trades nowhere. The
          controls stay visible but disabled, because hiding them would read as
          "this token is gone" rather than "one step is outstanding, and you
          can take it". */}
      {stranded && (
        <div className="mb-5">
          <Notice tone="caution" title="Waiting to be moved to its pool">
            {symbol} reached its graduation threshold, so the bonding curve has stopped and its pool hasn’t been created
            yet. Until that runs it can’t be bought or sold. Anyone can run it: it moves the curve’s SOL and remaining
            tokens into the pool and takes no cut.
          </Notice>
          <Button variant="go" size="lg" className="mt-2 w-full" onClick={onMigrate}>
            {connected ? "Create the pool" : "Connect to create the pool"}
          </Button>
        </div>
      )}

      {!venue && venueLoaded && (
        <Notice tone="caution" title="No price right now" className="mb-5">
          The bonding curve for {symbol} can’t be read, so there’s nothing to quote and an order would most likely fail.
        </Notice>
      )}

      <div role="group" aria-label="Order side" className="grid grid-cols-2 rounded-full bg-matte p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            onClick={() => onSide(s)}
            className={cn(
              "min-h-[42px] rounded-full font-semibold transition-colors",
              side === s ? "bg-ink text-matte" : "text-dim hover:text-ink",
            )}
          >
            {s === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>

      <label className="mt-4.5 flex items-baseline gap-2.5 focus-within:shadow-[0_2px_0_var(--signal)]">
        <input
          value={amount}
          onChange={(e) => onAmount(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
          placeholder="0"
          inputMode="decimal"
          autoComplete="off"
          aria-label={buying ? "SOL to spend" : `${symbol} to sell`}
          className="w-full min-w-0 bg-transparent text-[54px] leading-none font-semibold tracking-[-0.04em] outline-none placeholder:text-[#6f6f6b]"
        />
        <span className="text-dim">{unit}</span>
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[14px] text-dim">
        {(
          [
            ["25%", 0.25],
            ["50%", 0.5],
            ["Max", 1],
          ] as const
        ).map(([label, frac]) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              // Max on a buy keeps back enough SOL for the network fee, or the
              // order would fail for want of it.
              const usable = buying ? Math.max(0, frac === 1 ? balance - 0.01 : balance * frac) : balance * frac;
              onAmount(buying ? (Math.floor(usable * 1000) / 1000).toFixed(3) : String(Math.floor(usable)));
            }}
            className="min-h-8.5 rounded-full bg-raised px-3 text-ink transition-colors hover:bg-line"
          >
            {label}
          </button>
        ))}
        <span className="ml-auto">
          {balanceLoading
            ? "Reading balance…"
            : buying
              ? `${balance.toFixed(2)} SOL`
              : `${balance.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${symbol}`}
        </span>
      </div>

      {curve && outlook && (
        <div className="mt-5">
          <OrderCurve
            openedAt={openedAt}
            raised={raised}
            after={raised + (buying ? spend * (1 - feeBps / 10_000) : -(receive / (1 - feeBps / 10_000)))}
            goal={outlook.thresholdSol}
            side={side}
          />
        </div>
      )}

      <dl className="mt-4 grid gap-1.5 text-[15px]">
        <Line k="You get about">
          {receive.toLocaleString("en-US", { maximumFractionDigits: buying ? 0 : 4 })} {buying ? symbol : "SOL"}
        </Line>
        {/* Spot from the venue that will fill the order, with what this order
            does to it underneath, so the cost of size is a number and not
            something to work out. */}
        {venue && (
          <>
            <Line k="Price now">{venueSpot(venue, decimals).toPrecision(4)} SOL</Line>
            <Line k="Price moves">
              <span className={move < 0 ? "text-noise" : undefined}>{signed(move, 1, "%")}</span>
            </Line>
          </>
        )}
        <Line k="Slippage limit">1%</Line>
      </dl>

      {/* Shown before the trade, not after. Crossing the threshold ends trading
          on the curve inside the same instruction that crosses it, and nothing
          can move a curve back under the line. */}
      {wouldGraduate && (
        <Notice tone="danger" title="This buy would graduate the token" className="mt-4">
          It fills the curve at {outlook!.thresholdSol.toFixed(0)} SOL. The curve then closes for good, sells included,
          until someone creates the pool. Anyone can do that, you included. Buy{" "}
          {outlook!.remainingSol > 0.001 ? `under ${outlook!.remainingSol.toFixed(3)} SOL` : "less"} to keep it on the
          curve.
        </Notice>
      )}

      <Button
        type="submit"
        size="lg"
        variant={buying ? "go" : "danger"}
        disabled={stranded || tx === "pending" || (connected && (spend <= 0 || short))}
        className="mt-4 w-full"
      >
        {stranded
          ? "Needs its pool first"
          : !connected
            ? "Connect to trade"
            : spend <= 0
              ? "Enter an amount"
              : short
                ? `Not enough ${unit}`
                : wouldGraduate
                  ? // The consequence is on the button too, for anyone who
                    // skims past the notice above it.
                    `Buy and graduate ${symbol}`
                  : `${buying ? "Buy" : "Sell"} ${symbol}`}
      </Button>
      {/* The venue that will fill the order, not the one the token launched
          on: after graduation they're different. */}
      <p className="mt-2.5 text-[14px] text-dim">
        {venue?.kind === "pool"
          ? "Graduated. Trades on its own pool."
          : stranded
            ? "The curve has closed."
            : "Trades on the bonding curve."}{" "}
        {(feeBps / 100).toFixed(feeBps % 100 ? 1 : 0)}% fee, included above.
      </p>

      {tx && (
        <div className="mt-4">
          <TxStatus
            onDismiss={onDismissTx}
            state={tx}
            title={tx === "pending" ? "Confirming…" : tx === "confirmed" ? "Done" : "That didn’t go through"}
            detail={
              tx === "failed" && txErr
                ? txErr.slice(0, 140)
                : tx === "pending"
                  ? "Approve it in your wallet if it asks."
                  : "The new balance shows in a few seconds."
            }
            signature={txSig ? shortKey(txSig) : undefined}
            explorerUrl={txSig ? explorerTx(txSig) : undefined}
          />
        </div>
      )}
    </form>
  );
}

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-dim">{k}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
