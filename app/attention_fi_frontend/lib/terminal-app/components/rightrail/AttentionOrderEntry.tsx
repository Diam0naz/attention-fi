"use client";

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { useWallet } from "@/components/wallet/wallet-provider";
import { explorerTx } from "@/lib/solana/config";
import { fetchGlobal } from "@/lib/solana/curve";
import { handleToMint } from "@/lib/solana/registry";
import {
  graduateToken,
  graduationOutlook,
  resolveVenue,
  tradeOnVenue,
  venueQuote,
  venueSpot,
  type Venue,
} from "@/lib/solana/venue";
import { useProgram, useReadonlyProgram } from "@/lib/solana/use-program";
import { useSolBalance } from "@/lib/solana/use-sol-balance";
import { useTokenBalance } from "@/lib/solana/use-token-balance";
import { cn } from "@/lib/terminal-app/lib/cn";
import { fmtPrice, fmtQty } from "@/lib/terminal-app/lib/format";
import { useTokenLabel } from "@/lib/terminal-app/lib/token-label";
import { useSettings } from "@/lib/terminal-app/stores/settings";
import { useTrading } from "@/lib/terminal-app/stores/trading";

type TxState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "success"; sig: string }
  | { kind: "error"; message: string };

const SLIPPAGE_OPTIONS = [50, 100, 200] as const;

// Global config (fees, decimals) never changes after init — fetch it once per
// session instead of on every quote poll; the public devnet RPC rate-limits.
let globalOnce: ReturnType<typeof fetchGlobal> | null = null;
function getGlobalOnce(program: Parameters<typeof fetchGlobal>[0]) {
  globalOnce ??= fetchGlobal(program);
  return globalOnce;
}

/**
 * Real order ticket against the AttentionFi bonding curve on devnet.
 * Buys are denominated in SOL in, sells in tokens in — mirroring the
 * program's buy/sell instructions. Quotes are estimates from current
 * reserves; the transaction carries slippage-protected minimums.
 */
/** Quick-size fractions of the available balance. */
const SIZE_FRACTIONS = [0.25, 0.5, 0.75, 1] as const;

/** Left unspent when sizing a buy off the SOL balance, for fees and rent. */
const GAS_RESERVE_SOL = 0.01;

/**
 * Format a computed size for the amount input.
 *
 * Trimmed rather than rounded to a fixed precision: rounding up could ask to
 * spend more than the wallet holds, and a trailing-zero string in a number
 * input reads as sloppy. 9 places covers lamport precision without notation.
 */
function fmtAmount(n: number): string {
  if (n <= 0) return "0";
  return Number(n.toFixed(9)).toString();
}

export function AttentionOrderEntry() {
  const symbol = useSettings((s) => s.symbol);
  const { connected, address } = useWallet();
  const program = useProgram();
  const readonly = useReadonlyProgram();

  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("0.1");
  const [slippageBps, setSlippageBps] = useState<number>(100);
  const [venue, setVenue] = useState<Venue | null>(null);
  const [decimals, setDecimals] = useState(6);
  const [feeBps, setFeeBps] = useState(100);
  const [graduationLamports, setGraduationLamports] = useState(0n);
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const [walletModal, setWalletModal] = useState(false);

  const { ticker, handle } = useTokenLabel();
  const mint = handleToMint(symbol);
  const tokenBalance = useTokenBalance(mint?.toBase58() ?? "");
  const solBalance = useSolBalance();

  // Switching market invalidates both the quote and any transaction result
  // still on screen. Cleared during render so there is no frame in which the
  // new symbol is shown next to the old market's reserves — the number the
  // trader would be sizing an order against.
  const [prevSymbol, setPrevSymbol] = useState(symbol);
  if (symbol !== prevSymbol) {
    setPrevSymbol(symbol);
    setVenue(null);
    setTx({ kind: "idle" });
  }

  // keep the quote fresh while the ticket is open
  useEffect(() => {
    if (!mint) return;
    let cancelled = false;
    const load = async () => {
      const [v, g] = await Promise.all([resolveVenue(readonly, mint), getGlobalOnce(readonly)]);
      if (cancelled) return;
      if (v) setVenue(v);
      if (g) {
        setDecimals(g.tokenDecimals);
        setFeeBps(g.feeBps);
        setGraduationLamports(g.graduationSol);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, readonly]);

  if (!mint) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1 p-4 text-center">
        <span className="text-[14px] text-mid">@{symbol} isn&apos;t a live AttentionFi token</span>
        <span className="text-2xs text-low">
          Pick a launched token from the watchlist, or launch one from /launch
        </span>
      </div>
    );
  }

  // What a percentage button is a percentage *of*. Buying spends SOL, selling
  // spends tokens, so the two sides size against different balances.
  //
  // The buy side holds back GAS_RESERVE_SOL. "MAX" that spends the literal
  // whole balance leaves nothing for the transaction fee, so the trade it
  // offers is the one trade guaranteed to fail.
  const sizeBase =
    side === "buy"
      ? solBalance === null
        ? null
        : Math.max(0, solBalance - GAS_RESERVE_SOL)
      : tokenBalance;

  const amountNum = parseFloat(amount) || 0;
  const spot = venue ? venueSpot(venue, decimals) : 0;
  const estimate = venue ? venueQuote(venue, side, amountNum, decimals, feeBps) : 0;
  // Nothing trades between completion and migration, so the ticket becomes a
  // graduate button rather than a buy button that is certain to fail.
  const stranded = venue?.kind === "stranded";
  // Whether this order would tip the curve over its threshold. Surfaced before
  // submitting, since the crossing can't be undone by any later transaction.
  const outlook =
    venue && graduationLamports > 0n
      ? graduationOutlook(venue, side === "buy" ? amountNum : 0, graduationLamports, feeBps)
      : null;
  const wouldGraduate = side === "buy" && !stranded && outlook?.crosses === true;

  const canSubmit =
    connected && program !== null && venue !== null && !stranded && amountNum > 0 && tx.kind !== "pending";

  const submit = async () => {
    if (!program || !address || !mint) return;
    setTx({ kind: "pending" });
    try {
      const trader = new PublicKey(address);
      const sig = await tradeOnVenue(program, trader, mint, side, amountNum, decimals, slippageBps);
      setTx({ kind: "success", sig });
      useTrading
        .getState()
        .appendLog(
          "fill",
          `${side.toUpperCase()} ${symbol} on-chain: ${
            side === "buy" ? `${amountNum} SOL in` : `${amountNum} tokens in`
          } (${sig.slice(0, 8)}…)`,
        );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Transaction failed";
      setTx({ kind: "error", message });
    }
  };

  const graduate = async () => {
    if (!program || !address || !mint) return;
    setTx({ kind: "pending" });
    try {
      const sig = await graduateToken(program, new PublicKey(address), mint);
      setTx({ kind: "success", sig });
      useTrading
        .getState()
        .appendLog("alert", `${symbol} migrated to its AMM pool (${sig.slice(0, 8)}…)`);
      const next = await resolveVenue(readonly, mint);
      if (next) setVenue(next);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Graduation failed";
      setTx({ kind: "error", message });
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3">
      <div className="flex items-center justify-between">
        {/* Ticker first: it's the unit every figure below is denominated in.
            The handle follows because it's the reason the market exists. */}
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="num truncate text-[14px] font-medium text-hi">{ticker}</span>
          <span className="num truncate text-2xs text-low">{handle}</span>
        </span>
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-2xs",
            !venue || stranded ? "bg-warn-muted text-warn" : "bg-up-muted text-up",
          )}
        >
          {!venue
            ? "Loading…"
            : venue.kind === "pool"
              ? "Pool, devnet"
              : stranded
                ? "Needs its pool"
                : "Curve, devnet"}
        </span>
      </div>

      {stranded && (
        <div className="bg-warn-muted p-2.5">
          <p className="text-2xs leading-snug text-warn">
            This token reached its graduation threshold, so the curve has stopped and its pool doesn&apos;t exist yet.
            Until that runs it can&apos;t be bought or sold.
          </p>
          <p className="mt-1 text-2xs leading-snug text-mid">
            Anyone can run it, including you. It moves the curve&apos;s SOL and
            remaining tokens into the pool and takes no cut.
          </p>
          <button
            type="button"
            disabled={!connected || !program || tx.kind === "pending"}
            className="mt-2 h-8 w-full rounded bg-warn text-2xs font-semibold text-black transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
            onClick={() => void graduate()}
          >
            {tx.kind === "pending"
              ? "Confirm in wallet…"
              : connected
                ? "Create the pool"
                : "Connect to create the pool"}
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-1 rounded-full bg-tinput p-0.5">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            className={cn(
              "h-8 rounded-full text-[14px] font-semibold transition-colors duration-150",
              s === side
                ? "bg-hi text-canvas"
                : "text-mid hover:bg-hover hover:text-hi",
            )}
            onClick={() => {
              setSide(s);
              setTx({ kind: "idle" });
            }}
          >
            {s === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between">
          <span className="text-2xs text-low">
            {side === "buy" ? "Spend (SOL)" : "Sell (tokens)"}
          </span>
          {sizeBase !== null && (
            <button
              type="button"
              onClick={() => setAmount(fmtAmount(sizeBase))}
              className="num text-2xs text-low transition-colors duration-150 hover:text-hi"
              title={side === "buy" ? "Spend your whole balance less gas" : "Sell everything"}
            >
              {side === "buy" ? "Avail" : "Held"} {fmtQty(sizeBase)}
            </button>
          )}
        </div>
        <input
          type="number"
          min="0"
          step="any"
          value={amount}
          className="num h-8 w-full rounded-sm bg-tinput px-2 text-right text-[14px] text-hi transition-colors duration-150 focus:border-focus focus:outline-none"
          onChange={(e) => setAmount(e.target.value)}
        />
        {sizeBase !== null && sizeBase > 0 && (
          <div className="mt-0.5 flex items-center gap-1">
            {SIZE_FRACTIONS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setAmount(fmtAmount(sizeBase * f))}
                className="num flex-1 rounded-full bg-elevated py-0.5 text-2xs text-mid transition-colors duration-150 hover:border-focus hover:text-hi"
              >
                {f === 1 ? "Max" : `${f * 100}%`}
              </button>
            ))}
          </div>
        )}
      </label>

      <div className="flex items-center justify-between">
        <span className="text-2xs text-low">Slippage</span>
        <div className="flex items-center rounded-full bg-tinput p-0.5">
          {SLIPPAGE_OPTIONS.map((bps) => (
            <button
              key={bps}
              type="button"
              className={cn(
                "num rounded-full px-1.5 py-0.5 text-2xs transition-colors duration-150",
                bps === slippageBps
                  ? "bg-hi text-canvas"
                  : "text-mid hover:bg-hover hover:text-hi",
              )}
              onClick={() => setSlippageBps(bps)}
            >
              {bps / 100}%
            </button>
          ))}
        </div>
      </div>

      <div className="num flex items-center justify-between text-2xs">
        <span className="text-low">Spot</span>
        <span className="text-mid">{spot > 0 ? `${fmtPrice(spot)} SOL` : "—"}</span>
      </div>
      <div className="num flex items-center justify-between text-2xs">
        <span className="text-low">Est. {side === "buy" ? "tokens out" : "SOL out"}</span>
        <span className="text-mid">
          {estimate > 0 ? (side === "buy" ? fmtQty(estimate) : fmtPrice(estimate)) : "—"}
        </span>
      </div>

      {outlook && !stranded && (
        <div className="num flex items-center justify-between text-2xs">
          <span className="text-low">To graduation</span>
          <span className={wouldGraduate ? "text-down" : "text-mid"}>
            {outlook.reservesSol.toFixed(1)}/{outlook.thresholdSol.toFixed(0)} SOL
          </span>
        </div>
      )}

      {/* Before the order, not after. The instruction that crosses the
          threshold also closes the curve — to buys and to sells — and no later
          transaction can reopen it. */}
      {wouldGraduate && (
        <div className="bg-down-muted p-2.5">
          <p className="text-2xs leading-snug text-down">
            This buy graduates {ticker}. The curve closes for good, sells included, until someone creates the pool.
          </p>
          <p className="mt-1 text-2xs leading-snug text-mid">
            Anyone can do that straight after, including you. Keep the order under{" "}
            {outlook!.remainingSol.toFixed(3)} SOL to leave it trading.
          </p>
        </div>
      )}

      {connected ? (
        <button
          type="button"
          disabled={!canSubmit}
          className={cn(
            "h-10 rounded-full text-[14px] font-semibold text-canvas transition-opacity duration-150",
            side === "buy" ? "bg-tacc hover:opacity-90" : "bg-down hover:opacity-90",
          )}
          onClick={() => void submit()}
        >
          {tx.kind === "pending"
            ? "Confirm in wallet…"
            : wouldGraduate
              ? `Buy and graduate ${ticker}`
              : `${side === "buy" ? "Buy" : "Sell"} ${ticker}`}
        </button>
      ) : (
        <button
          type="button"
          className="h-10 rounded border border-focus bg-tacc-muted text-[14px] font-medium text-tacc transition-colors duration-150 hover:bg-hover"
          onClick={() => setWalletModal(true)}
        >
          Connect wallet to trade
        </button>
      )}

      {tx.kind === "success" && (
        <a
          href={explorerTx(tx.sig)}
          target="_blank"
          rel="noreferrer"
          className="num truncate text-2xs text-up underline-offset-2 hover:underline"
        >
          Confirmed: {tx.sig.slice(0, 20)}…
        </a>
      )}
      {tx.kind === "error" && (
        <p className="text-2xs leading-snug text-down">{tx.message}</p>
      )}

      <p className="text-2xs leading-snug text-low">
        {venue?.kind === "pool"
          ? "Graduated. Trades on its own pool, on devnet. The estimate already takes off the swap fee."
          : "Trades on the bonding curve, on devnet. The estimate already takes off the fee."}
      </p>
      <WalletConnectModal open={walletModal} onClose={() => setWalletModal(false)} />
    </div>
  );
}
