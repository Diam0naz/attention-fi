"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { APP_NAME } from "@/lib/config";
import { cn } from "@/lib/utils";
import { type TokenDetail } from "@/lib/mock-data";
import { shortKey, signed, usd } from "@/lib/format";
import { POINTS_PER_DAY, pointsOver, recorded } from "@/lib/mindshare-history";
import { useMindshareHistory } from "@/lib/use-mindshare-history";
import { Avatar } from "@/components/feed/avatar";
import { Footer } from "@/components/feed/footer";
import { isMeasured, MindshareDot, sourceTitle } from "@/components/feed/mindshare-source";
import { PriceChart } from "@/components/token/price-chart";
import { TokenCharts } from "@/components/token/token-charts";
import { Ticket, type Side } from "@/components/token/ticket";
import { Mentions } from "@/components/token/mentions";
import { OnchainMindshare } from "@/components/token/onchain-mindshare";
import { DisavowBanner } from "@/components/token/disavow-banner";
import { AuctionPanel } from "@/components/token/auction-panel";
import { ConvictionPanel } from "@/components/token/conviction-panel";
import { RevenuePanel } from "@/components/token/revenue-panel";
import { useLiveTokenDetail } from "@/components/token/use-live-token";
import { MarketingPanel } from "@/components/marketing/marketing-panel";
import { buttonVariants } from "@/components/ui/button";
import { Figure, Rolling, RollingUsd } from "@/components/ui/figure";
import { Notice } from "@/components/ui/notice";
import { RefreshButton } from "@/components/ui/refresh-button";
import { RiskDisclaimer } from "@/components/ui/risk-disclaimer";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { useWallet } from "@/components/wallet/wallet-provider";
import { type TxState } from "@/components/wallet/tx-status";
import { useTokenIndex } from "@/lib/token-index";
import { useProgram } from "@/lib/solana/use-program";
import { useSolBalance } from "@/lib/solana/use-sol-balance";
import { useTokenBalance } from "@/lib/solana/use-token-balance";
import { handleToMint } from "@/lib/solana/registry";
import { useVenue } from "@/lib/solana/use-venue";
import { mechanismInScope, SCOPE } from "@/lib/scope";
import { useTokenHolders, useTokenTrades, type TradeRow } from "@/lib/solana/use-token-activity";
import type { HolderRow } from "@/lib/solana/holders";
import { graduateToken, graduationOutlook, tradeOnVenue, venueQuote } from "@/lib/solana/venue";
import { explorerTx } from "@/lib/solana/config";

const TABS = ["Trades", "Holders", "Attention", "Campaigns", "About"] as const;
type Tab = (typeof TABS)[number];

/** Compact "how long ago", from a block time. */
function sinceLabel(blockTime: number | null): string {
  if (!blockTime) return "Unknown";
  const s = Math.max(0, Math.floor(Date.now() / 1000) - blockTime);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

export function TokenDetailTerminal({ token: tokenProp }: { token: TokenDetail }) {
  // Mock now, upgraded to live on-chain curve state when the token is deployed.
  const { token, source, refresh } = useLiveTokenDetail(tokenProp);
  const { connected, address } = useWallet();
  const program = useProgram();
  const solBalance = useSolBalance();
  const mintKey = handleToMint(token.handle);
  const tokenMint = mintKey?.toBase58() ?? "";
  // Which venue is live decides both the quote and where the order goes.
  const {
    venue,
    decimals: venueDecimals,
    feeBps,
    graduationLamports,
    loaded: venueLoaded,
    refresh: refreshVenue,
  } = useVenue(mintKey);
  // How many of THIS token the wallet holds (null when none / unregistered).
  const heldTokens = useTokenBalance(tokenMint);
  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");
  const [walletOpen, setWalletOpen] = useState(false);
  const [tx, setTx] = useState<TxState | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [txErr, setTxErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("Trades");

  const { data: history } = useMindshareHistory();
  const attention = history?.series.find((h) => h.handle === token.handle.toLowerCase());
  const line = recorded(attention);
  const today = line.length > POINTS_PER_DAY ? pointsOver(line, line.length - 1, 1) : null;

  // Take mindshare from the shared index rather than the static catalog, so the
  // number and its measured/simulated label always describe the same thing.
  const { tokens: indexed } = useTokenIndex();
  const indexEntry = useMemo(
    () => indexed.find((t) => t.handle.toLowerCase() === token.handle.toLowerCase()),
    [indexed, token.handle],
  );
  const mindshareValue = line[line.length - 1] ?? indexEntry?.mindshare ?? token.mindshare;
  const mindshareSource = attention?.source ?? indexEntry?.mindshareSource;
  const vertical = indexEntry?.vertical ?? token.vertical;
  // Place among accounts whose share comes from the same kind of source.
  const place =
    1 +
    (history?.series ?? []).filter(
      (s) => isMeasured(s.source) === isMeasured(mindshareSource) && (s.values[s.values.length - 1] ?? 0) > mindshareValue,
    ).length;

  // Real activity, from the indexer and the token's own accounts. Both used to
  // be generated from a hash of the handle — stable across reloads, plausibly
  // shaped, and describing nothing.
  const { trades, tradesUnavailable, loaded: tradesLoaded } = useTokenTrades(tokenMint);
  const {
    holders,
    truncated: holdersTruncated,
    loaded: holdersLoaded,
  } = useTokenHolders(tokenMint, { creator: venue?.curve?.creator ?? null, viewer: address });

  const amt = parseFloat(amount) || 0;
  // Quoted from the venue that will actually fill the order. With no venue
  // there is no order, so there is nothing to estimate.
  const receive = venue ? venueQuote(venue, side, amt, venueDecimals, feeBps) : 0;
  // Between completion and migration the token trades nowhere — the curve
  // refuses and the pool doesn't exist yet.
  const stranded = venue?.kind === "stranded";
  // Whether *this* buy would graduate the token. Checked before the trade
  // rather than reported after, because crossing the line can't be undone.
  const outlook =
    venue && graduationLamports > 0n
      ? graduationOutlook(venue, side === "buy" ? amt : 0, graduationLamports, feeBps)
      : null;
  const wouldGraduate = side === "buy" && !stranded && outlook?.crosses === true;
  // Balance for the active side: SOL when buying, token holdings when selling.
  const sideBalance = side === "buy" ? (solBalance ?? 0) : (heldTokens ?? 0);
  const balLoading = connected && (side === "buy" ? solBalance == null : heldTokens == null);

  async function submit() {
    if (!connected) return setWalletOpen(true);
    if (amt <= 0) return;

    const mint = handleToMint(token.handle);
    setTx("pending");
    setTxSig(null);
    setTxErr(null);

    if (!program || !mint || !address) {
      setTxErr("Your wallet isn't ready to sign. Reconnect it and try again.");
      setTx("failed");
      return;
    }

    try {
      const wallet = new PublicKey(address);
      const sig = await tradeOnVenue(program, wallet, mint, side, amt, venueDecimals);
      setTxSig(sig);
      setTx("confirmed");
    } catch (e) {
      setTxErr(e instanceof Error ? e.message : String(e));
      setTx("failed");
    }
  }

  /**
   * Run the curve→pool migration. Exposed to anyone, not just the creator: the
   * curve stops trading the moment it completes, so gating this on the creator
   * showing up would strand every holder until they did.
   */
  async function migrate() {
    if (!connected) return setWalletOpen(true);
    const mint = handleToMint(token.handle);
    if (!program || !mint || !address) return;
    setTx("pending");
    setTxSig(null);
    setTxErr(null);
    try {
      const sig = await graduateToken(program, new PublicKey(address), mint);
      setTxSig(sig);
      setTx("confirmed");
      refreshVenue();
    } catch (e) {
      setTxErr(e instanceof Error ? e.message : String(e));
      setTx("failed");
    }
  }

  const launched = mintKey !== null;
  const graduated = venue?.kind === "pool";
  const wallets = holders.filter((h) => h.tag !== "curve" && h.tag !== "pool" && h.tag !== "others").length;
  const tabs = TABS.filter((t) => t !== "Campaigns" || (SCOPE.marketing && venue?.curve && tokenMint));

  return (
    <div>
      <main className="px-4 pt-4 pb-10 lg:px-6.5 lg:pt-6.5">
        {/* Before anything about price. A raw TokenDisavowed at the moment of
            signing is the worst place to learn this. */}
        <DisavowBanner mint={mintKey?.toBase58() ?? null} />

        <header className="mb-6 flex flex-wrap items-end gap-x-10 gap-y-3">
          <h1
            className={cn(
              "flex flex-[1_1_320px] items-center gap-4 font-[640] tracking-[-0.035em] [overflow-wrap:anywhere]",
              // Long handles step down so they stay on one line.
              token.handle.length > 9 ? "text-[clamp(30px,4vw,56px)]" : "text-[clamp(38px,5.6vw,78px)]",
            )}
          >
            {token.image && <Avatar handle={token.handle} image={token.image} className="size-[0.95em]" />}
            {token.handle}
          </h1>
          <div className="grid grid-cols-[1.4fr_1fr_1fr] gap-x-4 sm:flex sm:flex-wrap sm:gap-x-9 sm:gap-y-3.5">
            <Figure
              value={<Rolling value={mindshareValue} decimals={2} suffix="%" className="text-signal" />}
              label={
                <span className="flex items-start gap-2" title={sourceTitle(mindshareSource)}>
                  <MindshareDot source={mindshareSource} className="mt-1.5" />
                  {isMeasured(mindshareSource) ? "of attention" : "of attention, simulated"}
                  {today !== null && `, ${signed(today, 2)} today`}
                </span>
              }
            />
            <Figure
              value={
                // A launched token's cap comes from its curve or not at all.
                launched && source !== "onchain" ? (
                  <span className="text-dim">{venueLoaded ? "No data" : "…"}</span>
                ) : (
                  <RollingUsd value={token.marketCap} className={launched ? undefined : "text-dim"} />
                )
              }
              label={source === "onchain" ? "market cap, live" : launched ? "market cap" : "example market cap"}
            />
            <Figure
              value={history ? `#${place}` : "…"}
              label={
                <span className="flex items-center gap-1.5">
                  by share, {vertical}
                  {token.verified && <BadgeCheck aria-label="Owner verified" className="size-4 text-ink" />}
                </span>
              }
            />
          </div>
        </header>

        {/* On a phone: chart, then the order, then everything else. On a wide
            screen the order sits beside both and stays in view. */}
        <div className="grid gap-x-6 gap-y-8 lg:grid-cols-[minmax(0,1fr)_316px] xl:grid-cols-[minmax(0,1fr)_348px] xl:gap-x-8.5">
          <div className="min-w-0 self-start">
            <PriceChart handle={token.handle} marketCap={token.marketCap} mint={tokenMint || undefined} />

            {/* Beside the price, which is the only place this does any work: at
                the bottom of a page the buyer never scrolls to, it's worth
                nothing. */}
            <div className="mt-4 flex flex-wrap items-start gap-x-8 gap-y-3">
              <RiskDisclaimer className="max-w-[80ch] flex-[1_1_360px]" />
              <div className="flex gap-1.5">
                <RefreshButton onRefresh={refresh} />
                {SCOPE.tokens && (
                  <Link href={`/terminal?symbol=${token.handle}`} className={buttonVariants({ size: "sm" })}>
                    Open in terminal
                  </Link>
                )}
              </div>
            </div>
          </div>

          <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <div className="lg:sticky lg:top-5">
              {token.mechanism && !mechanismInScope(token.mechanism) ? (
                // Launched before the scope was narrowed (lib/scope.ts). Its panel
                // stays in the code but isn't offered, so nothing here can send one
                // of that mechanism's instructions.
                <Notice title="Can't be traded here">
                  This token was launched with a mechanism that isn’t available in this version of {APP_NAME}.
                </Notice>
              ) : token.mechanism === "dutch" ? (
                <AuctionPanel mint={tokenMint} symbol={token.symbol} />
              ) : token.mechanism === "conviction" ? (
                <ConvictionPanel mint={tokenMint} symbol={token.symbol} />
              ) : token.mechanism === "revenue" ? (
                <RevenuePanel mint={tokenMint} symbol={token.symbol} />
              ) : (
                <Ticket
                  symbol={token.symbol}
                  handle={token.handle}
                  launched={launched}
                  venue={venue}
                  venueLoaded={venueLoaded}
                  decimals={venueDecimals}
                  feeBps={feeBps}
                  outlook={outlook}
                  wouldGraduate={wouldGraduate}
                  side={side}
                  onSide={(next) => {
                    setSide(next);
                    // The two sides are in different units, so an amount typed for
                    // one means nothing on the other.
                    setAmount("");
                  }}
                  amount={amount}
                  onAmount={setAmount}
                  balance={sideBalance}
                  balanceLoading={balLoading}
                  receive={receive}
                  connected={connected}
                  tx={tx}
                  txSig={txSig}
                  txErr={txErr}
                  onDismissTx={() => setTx(null)}
                  onSubmit={() => void submit()}
                  onMigrate={() => void migrate()}
                />
              )}
            </div>
          </div>

          <div className="min-w-0 self-start">
            <TokenCharts handle={token.handle} mint={tokenMint} launched={launched} loaded={venueLoaded} graduated={graduated} outlook={outlook} />

            <div role="tablist" aria-label="Details" className="af-scrollbar-x mt-10 flex gap-6.5 overflow-x-auto">
              {tabs.map((t) => (
                <button
                  key={t}
                  role="tab"
                  type="button"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={cn(
                    "min-h-11 text-[20px] font-semibold font-stretch-[108%] transition-colors",
                    tab === t ? "text-ink" : "text-[#8a8a86] hover:text-ink",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>

            <div role="tabpanel" aria-label={tab} className="mt-2">
              {tab === "Trades" && (
                <TradeTable
                  trades={trades}
                  empty={
                    !tradesLoaded
                      ? "Reading recent trades…"
                      : tradesUnavailable && launched
                        ? // "No trades yet" and "we can't see trades" are
                          // different facts, and one blank panel for both turns
                          // a deployment problem into a dead market.
                          "Trade history isn’t available on this deployment."
                        : launched
                          ? "No trades yet. Yours could be the first."
                          : "No token yet, so nothing has traded."
                  }
                />
              )}
              {tab === "Holders" &&
                (!holdersLoaded ? (
                  <p className="py-6 text-dim">Reading token accounts…</p>
                ) : holders.length === 0 ? (
                  <p className="py-6 text-dim">Nobody holds this token yet.</p>
                ) : (
                  <>
                    <table className="w-full">
                      <thead className="text-[14px] text-dim">
                        <tr>
                          <th className="py-2.5 text-left font-normal">Holder</th>
                          <th className="py-2.5 text-right font-normal">Share of supply</th>
                        </tr>
                      </thead>
                      <tbody>
                        {holders.map((h) => (
                          <tr key={h.wallet} className="border-t border-[#1c1c1c]">
                            <td className="py-2.5">{holderName(h)}</td>
                            <td className="py-2.5">
                              <span className="flex items-center justify-end gap-3.5">
                                <span className="h-1.5 w-[min(220px,34vw)] bg-raised">
                                  <span
                                    className={cn("block h-full", h.tag === "you" ? "bg-signal" : "bg-ink")}
                                    style={{ width: `${Math.min(100, h.pct)}%` }}
                                  />
                                </span>
                                <span className="w-14 text-right">{h.pct.toFixed(1)}%</span>
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {/* The RPC returns the top 20 accounts, so past that we know
                        the remaining supply but not how many wallets hold it. */}
                    {holdersTruncated && (
                      <p className="mt-3 text-[14px] text-dim">The 20 largest accounts. The rest are counted together.</p>
                    )}
                  </>
                ))}
              {tab === "Attention" && (
                <div className="grid gap-x-10 gap-y-8 pt-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                  <Mentions handle={token.handle} />
                  {/* What the chain knows, beside what the app measures. They
                      disagree by design: the app's figure is live, the chain's
                      was written by whoever last ran the oracle, and only the
                      latter is something the protocol could act on. */}
                  <OnchainMindshare mint={mintKey?.toBase58() ?? null} handle={token.handle} />
                </div>
              )}
              {tab === "Campaigns" && venue?.curve && (
                <MarketingPanel mint={tokenMint} symbol={token.symbol} creator={venue.curve.creator} />
              )}
              {tab === "About" && (
                <div className="grid gap-x-10 gap-y-6 pt-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                  <div className="max-w-[58ch]">
                    <p>
                      {token.symbol} tracks how much of the {vertical} conversation belongs to {token.handle}.{" "}
                      {graduated
                        ? "It has graduated, so it trades on its own pool and the curve is closed."
                        : `It trades on a bonding curve until ${(outlook?.thresholdSol ?? 85).toFixed(0)} SOL is raised, then moves to its own pool.`}
                    </p>
                    <a
                      href={`https://x.com/${token.handle}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-4 inline-block underline decoration-line underline-offset-4 hover:decoration-signal"
                    >
                      See {token.handle} on X
                    </a>
                  </div>
                  <dl className="grid content-start gap-2 text-[15px]">
                    {(
                      [
                        ["Name", token.name],
                        ["Symbol", token.symbol],
                        ["Supply", "1,000,000,000"],
                        ["Trading fee", `${(feeBps / 100).toFixed(feeBps % 100 ? 1 : 0)}%`],
                        ["Tier", token.tier],
                        ...(launched
                          ? ([
                              ["Holders", holdersLoaded ? `${wallets}${holdersTruncated ? "+" : ""}` : "Reading…"],
                              ["Liquidity", source === "onchain" ? usd(token.liquidityUsd) : "Reading…"],
                              ["Address", <CopyAddress key="a" address={tokenMint} />],
                            ] as [string, React.ReactNode][])
                          : []),
                      ] as [string, React.ReactNode][]
                    ).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3">
                        <dt className="text-dim">{k}</dt>
                        <dd className="text-right">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <Footer />
      <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}

function TradeTable({ trades, empty }: { trades: TradeRow[]; empty: string }) {
  if (trades.length === 0) return <p className="py-6 text-dim">{empty}</p>;
  return (
    <table className="w-full">
      <thead className="text-[14px] text-dim">
        <tr>
          <th className="py-2.5 text-left font-normal">Side</th>
          <th className="py-2.5 text-right font-normal">SOL</th>
          <th className="py-2.5 text-right font-normal">Wallet</th>
          <th className="py-2.5 text-right font-normal">Ago</th>
        </tr>
      </thead>
      <tbody>
        {trades.map((t) => (
          // Keyed by signature, so a trade that wasn't in the last poll mounts
          // fresh and its row lights up once.
          <tr key={t.signature} className="af-arrive border-t border-[#1c1c1c]">
            <td className={cn("py-2.5", t.side === "sell" && "text-noise")}>
              {t.side === "buy" ? "Buy" : "Sell"}
              {/* Which venue filled it. After graduation these are the same
                  market to a trader but a different instruction on-chain. */}
              {t.onPool && <span className="text-[14px] text-dim"> on the pool</span>}
            </td>
            <td className="py-2.5 text-right">{t.sol.toFixed(3)}</td>
            <td className="py-2.5 text-right text-dim">
              <a
                href={explorerTx(t.signature)}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-line underline-offset-4 hover:text-ink"
              >
                {t.wallet ? shortKey(t.wallet) : "See it"}
              </a>
            </td>
            <td className="py-2.5 text-right text-dim">{sinceLabel(t.blockTime)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function holderName(h: HolderRow): React.ReactNode {
  if (h.tag === "curve") return "Bonding curve";
  if (h.tag === "pool") return "Pool";
  if (h.tag === "others") return <span className="text-dim">Everyone else</span>;
  if (h.tag === "you") return <b className="font-semibold">You</b>;
  return h.tag === "creator" ? `Creator, ${shortKey(h.wallet)}` : shortKey(h.wallet);
}

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(address).then(() => setCopied(true));
        setTimeout(() => setCopied(false), 1500);
      }}
      className="underline decoration-line underline-offset-4 hover:decoration-signal"
    >
      {copied ? "Copied" : shortKey(address)}
    </button>
  );
}
