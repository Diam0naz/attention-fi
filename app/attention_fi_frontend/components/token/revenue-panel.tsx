"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { Coins } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWallet } from "@/components/wallet/wallet-provider";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { TxStatus, type TxState } from "@/components/wallet/tx-status";
import { useProgram, useReadonlyProgram } from "@/lib/solana/use-program";
import { fetchGlobal, fetchRevenueDetail, type RevenueDetail } from "@/lib/solana/curve";
import { buyRevenue, claimRevenue, depositRevenue } from "@/lib/solana/trade";
import { useSolBalance } from "@/lib/solana/use-sol-balance";
import { explorerTx } from "@/lib/solana/config";
import { RefreshButton } from "@/components/ui/refresh-button";

/**
 * Revenue-share trade panel.
 *
 * Deliberately not buy/sell tabs: shares sell at a fixed price from a finite
 * allocation and there is no sell side — the return is the revenue stream, not
 * a price move. So the two actions are "buy shares" and "claim revenue".
 */

const LAMPORTS_PER_SOL = 1_000_000_000;

const POLL_MS = 8_000;

/** Quick-size buttons, as a fraction of what the wallet can actually afford. */
const PERCENTS = [25, 50, 75, 100] as const;

/**
 * Leave a little SOL behind on MAX so the buy itself can pay fees and rent for
 * the stake account. Sizing to the exact balance guarantees a failed
 * transaction.
 */
const SOL_BUFFER = 0.01;

export function RevenuePanel({ mint, symbol }: { mint: string; symbol: string }) {
  const { connected, address } = useWallet();
  const program = useProgram();
  const readonly = useReadonlyProgram();

  const [detail, setDetail] = useState<RevenueDetail | null>(null);
  const [decimals, setDecimals] = useState(6);
  const [feeBps, setFeeBps] = useState(0);
  const [shares, setShares] = useState("");
  const [walletOpen, setWalletOpen] = useState(false);
  const [tx, setTx] = useState<TxState | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [txErr, setTxErr] = useState<string | null>(null);
  const [action, setAction] = useState<"buy" | "claim" | "deposit">("buy");
  const [depositSol, setDepositSol] = useState("");
  const walletSol = useSolBalance();

  const mintKey = useMemo(() => (mint ? new PublicKey(mint) : null), [mint]);

  const load = useCallback(async () => {
    if (!mintKey) return null;
    const global = await fetchGlobal(readonly);
    const dec = global?.tokenDecimals ?? 6;
    setDecimals(dec);
    setFeeBps(global?.feeBps ?? 0);
    return fetchRevenueDetail(readonly, mintKey, dec, address ? new PublicKey(address) : null);
  }, [readonly, mintKey, address]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const d = await load().catch(() => null);
      if (!cancelled) setDetail(d);
    })();
    const poll = setInterval(() => {
      void load()
        .then((d) => {
          if (!cancelled && d) setDetail(d);
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [load]);

  async function submit(kind: "buy" | "claim" | "deposit") {
    if (!program || !address || !mintKey) return setWalletOpen(true);
    setAction(kind);
    setTxErr(null);
    setTx("pending");
    try {
      const signer = new PublicKey(address);
      let sig: string;
      if (kind === "buy") {
        sig = await buyRevenue(program, signer, mintKey, Number(shares), decimals);
      } else if (kind === "claim") {
        sig = await claimRevenue(program, signer, mintKey);
      } else {
        sig = await depositRevenue(
          program,
          signer,
          mintKey,
          BigInt(Math.floor(Number(depositSol) * LAMPORTS_PER_SOL)),
        );
      }
      setTxSig(sig);
      setTx("confirmed");
      if (kind === "buy") setShares("");
      if (kind === "deposit") setDepositSol("");
      setDetail(await load().catch(() => detail));
    } catch (e) {
      setTxErr(e instanceof Error ? e.message : "Transaction failed");
      setTx("failed");
    }
  }

  if (!detail) {
    return (
      <div className="bg-surface p-4 text-[14px] text-dim">
        Loading revenue share…
      </div>
    );
  }

  const n = Number(shares);
  const validShares = Number.isFinite(n) && n > 0 && n <= detail.remainingShares;
  const cost = validShares ? n * detail.sharePriceSol : 0;
  const fee = cost * (feeBps / 10_000);
  const total = cost + fee;
  const soldOut = detail.remainingBaseUnits === 0n;
  const claimable = detail.stake?.claimableSol ?? 0;

  // Creator-side deposit. `total_staked` is the divisor the program splits a
  // deposit by, so at zero there is no correct answer and `deposit_revenue`
  // refuses — checked here so the control explains itself instead of failing.
  const isCreator = address !== null && address === detail.creator;
  const noStakers = detail.totalStakedShares <= 0;
  const depositAmount = Number(depositSol);
  const validDeposit =
    Number.isFinite(depositAmount) &&
    depositAmount > 0 &&
    !noStakers &&
    (walletSol === null || depositAmount <= walletSol);
  const depositPerShare =
    validDeposit && detail.totalStakedShares > 0 ? depositAmount / detail.totalStakedShares : 0;

  // Price + fee, so a percentage of the balance buys shares the wallet can
  // actually pay for rather than tipping into "insufficient funds" at signing.
  const costPerShare = detail.sharePriceSol * (1 + feeBps / 10_000);
  const spendable = Math.max(0, (walletSol ?? 0) - SOL_BUFFER);
  const affordable = costPerShare > 0 ? spendable / costPerShare : 0;
  // Never suggest more than is left in the allocation.
  const maxShares = Math.min(affordable, detail.remainingShares);
  const overBalance = walletSol !== null && total > walletSol;

  function setPercent(pct: number) {
    const target = (maxShares * pct) / 100;
    if (target <= 0) return setShares("");
    // Shares are divisible, but whole ones read better; keep decimals only
    // when the affordable size is genuinely below one.
    setShares(target >= 1 ? String(Math.floor(target)) : target.toFixed(4));
  }

  return (
    <div className="bg-surface p-4">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-dim">
          Revenue share
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-signal">
            {detail.revenueReservesSol.toFixed(4)} SOL distributed
          </span>
          <RefreshButton onRefresh={async () => setDetail(await load())} label="" />
        </div>
      </div>

      <div className="mt-3">
        <div className="text-[24px] font-semibold tabular-nums">
          {detail.sharePriceSol.toFixed(6)} <span className="text-[14px] text-dim">SOL</span>
        </div>
        <div className="mt-0.5 text-[13px] text-dim">
          PER SHARE · fixed price
        </div>
        {/* Stated plainly because this mechanism behaves unlike the others on
            the site: no curve, no sell side, and the return arrives as
            deposits rather than as price movement. */}
        <p className="mt-2 rounded-sm border border-line bg-matte px-3 py-2 text-[13px] leading-relaxed text-dim">
          <span className="text-ink">How this works.</span> You buy a fixed slice of{" "}
          {symbol}&apos;s revenue. The creator deposits earnings over time and each share
          accrues a pro-rata cut, which you claim below. The price never moves and there is
          no sell side — shares are held for the stream, not resold for a gain.
        </p>
      </div>

      <div className="mt-3">
        <div className="h-1 w-full overflow-hidden rounded-full bg-raised">
          <div
            className="h-full bg-signal transition-[width] duration-500"
            style={{ width: `${Math.min(100, detail.soldPct)}%` }}
          />
        </div>
        <div className="mt-1 flex justify-between text-[13px] text-dim">
          <span>{detail.soldPct.toFixed(1)}% sold</span>
          <span>
            {detail.remainingShares.toLocaleString(undefined, { maximumFractionDigits: 0 })} left
          </span>
        </div>
      </div>

      {/* the holder's stake and what it has earned */}
      {detail.stake && (
        <div className="mt-3 rounded-sm border border-line bg-matte px-3 py-2.5">
          <div className="flex justify-between text-[13px]">
            <span className="text-dim">Your shares</span>
            <span className="text-ink">
              {detail.stake.stakedShares.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
          <div className="mt-1 flex justify-between text-[13px]">
            <span className="text-dim">Claimable</span>
            <span className={claimable > 0 ? "text-signal" : "text-dim"}>
              {claimable.toFixed(6)} SOL
            </span>
          </div>
          <button
            onClick={() => submit("claim")}
            disabled={claimable <= 0 || tx === "pending"}
            className="mt-2 flex w-full items-center justify-center gap-1.5 bg-surface py-2 text-[14px] font-semibold text-signal disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Coins className="h-3 w-3" />
            {claimable > 0 ? "Claim revenue" : "Nothing to claim"}
          </button>
        </div>
      )}

      {!soldOut && (
        <>
          <div className="mt-4 flex items-baseline justify-between">
            <label className="text-[13px] text-dim">
              Shares
            </label>
            <span className="text-[13px] text-dim">
              Balance{" "}
              <span className="text-ink">
                {walletSol === null ? "—" : `${walletSol.toFixed(4)} SOL`}
              </span>
            </span>
          </div>
          <input
            inputMode="decimal"
            value={shares}
            onChange={(e) => setShares(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0"
            className="mt-1 w-full rounded-sm border border-line bg-matte px-3 py-2 text-[15px] outline-none focus:border-signal/50"
          />
          {/* Sized off the balance, not off the remaining allocation alone —
              a percentage that can't be paid for is worse than no shortcut. */}
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {PERCENTS.map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => setPercent(pct)}
                disabled={maxShares <= 0}
                className="rounded-sm border border-line py-1.5 text-[13px] text-dim transition-colors hover:border-signal/40 hover:text-signal disabled:cursor-not-allowed disabled:opacity-40"
              >
                {pct === 100 ? "MAX" : `${pct}%`}
              </button>
            ))}
          </div>
          <div className="mt-1.5 text-[13px] text-dim">
            {walletSol === null
              ? "Connect a wallet to size a position."
              : maxShares <= 0
                ? "Not enough SOL to buy a share at this price."
                : `You can afford about ${Math.floor(maxShares).toLocaleString()} shares.`}
          </div>

          <div className="mt-2.5 flex justify-between text-[13px] text-dim">
            <span>Cost</span>
            <span className="text-ink">{cost > 0 ? `${cost.toFixed(6)} SOL` : "—"}</span>
          </div>
          <div className="mt-1 flex justify-between text-[13px] text-dim">
            <span>Protocol fee</span>
            <span>{cost > 0 ? `${fee.toFixed(6)} SOL` : "—"}</span>
          </div>
          <div className="mt-1.5 flex justify-between border-t border-line pt-1.5 text-[14px]">
            <span className="text-dim">Total</span>
            <span className={cn("font-semibold", overBalance ? "text-noise" : "text-ink")}>
              {cost > 0 ? `${total.toFixed(6)} SOL` : "—"}
            </span>
          </div>
          {overBalance && (
            <p className="mt-2 text-[13px] text-noise">
              That&apos;s more than your {walletSol?.toFixed(4)} SOL balance.
            </p>
          )}
          {n > detail.remainingShares && (
            <p className="mt-2 text-[13px] text-noise">
              Only {detail.remainingShares.toLocaleString(undefined, { maximumFractionDigits: 0 })}{" "}
              shares remain.
            </p>
          )}
        </>
      )}

      <button
        onClick={() => submit("buy")}
        disabled={soldOut || !validShares || overBalance}
        className={cn(
          "mt-4 w-full rounded-sm py-3 text-[15px] font-semibold text-matte",
          soldOut ? "bg-dim" : "bg-signal",
          !soldOut && (!validShares || overBalance) && "cursor-not-allowed opacity-40",
        )}
      >
        {soldOut ? "Fully allocated" : connected ? `BUY $${symbol} SHARES` : "Connect to buy"}
      </button>

      <p className="mt-2 text-center text-[13px] leading-relaxed text-dim">
        Shares earn a pro-rata cut of revenue the creator deposits. There&apos;s no sell side —
        the return is the stream, not a price move.
      </p>

      {/* The other half of the mechanism. Every buyer is told "the creator
          deposits earnings over time"; until this existed, nothing in the app
          could, so Claimable was structurally always zero. Shown only to the
          creator: the instruction is permissionless, but paying into someone
          else's pool is a donation, not a feature. */}
      {isCreator && (
        <div className="mt-4 bg-surface p-3">
          <div className="text-[13px] font-semibold text-signal">
            Deposit revenue
          </div>
          <p className="mt-1 text-[14px] leading-relaxed text-soft">
            Pay earnings into the pool. It splits pro-rata across every share sold, right now
            — holders claim their cut whenever they like.
          </p>
          {noStakers ? (
            <p className="mt-2 text-[13px] text-noise">
              No shares sold yet. A deposit has nobody to split across, so the program refuses
              it — sell at least one share first.
            </p>
          ) : (
            <>
              <input
                inputMode="decimal"
                value={depositSol}
                onChange={(e) => setDepositSol(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="0.0"
                className="mt-2 w-full rounded-sm border border-line bg-matte px-3 py-2 text-[15px] outline-none focus:border-signal/50"
              />
              <div className="mt-1.5 flex justify-between text-[13px] text-dim">
                <span>Per share</span>
                <span className="text-ink">
                  {depositPerShare > 0 ? `${depositPerShare.toFixed(8)} SOL` : "—"}
                </span>
              </div>
              <button
                onClick={() => void submit("deposit")}
                disabled={!validDeposit || tx === "pending"}
                className="mt-2 w-full bg-surface py-2 text-[14px] font-semibold text-signal disabled:cursor-not-allowed disabled:opacity-40"
              >
                {tx === "pending" && action === "deposit" ? "Depositing…" : "Deposit to holders"}
              </button>
            </>
          )}
        </div>
      )}

      {tx && (
        <div className="mt-3">
          <TxStatus
            onDismiss={() => setTx(null)}
            state={tx}
            title={
              tx === "pending"
                ? "Confirming…"
                : tx === "failed"
                  ? "Transaction failed"
                  : action === "claim"
                    ? "Revenue claimed"
                    : "Shares bought"
            }
            detail={tx === "failed" && txErr ? txErr.slice(0, 90) : `$${symbol} · revenue share`}
            signature={txSig ?? undefined}
            explorerUrl={txSig ? explorerTx(txSig) : undefined}
          />
        </div>
      )}

      <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}
