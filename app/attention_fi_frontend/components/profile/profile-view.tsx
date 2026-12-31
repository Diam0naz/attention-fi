"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, Camera } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWallet } from "@/components/wallet/wallet-provider";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { Footer } from "@/components/feed/footer";
import { NftCard, type NftCardData } from "@/components/nft/nft-card";
import { NftLanyard } from "@/components/nft/nft-lanyard";
import { useOwnedNfts } from "@/components/nft/use-owned-nfts";
import { useSolBalance } from "@/lib/solana/use-sol-balance";
import { useTokenBalance } from "@/lib/solana/use-token-balance";
import { USDC_MINT } from "@/lib/solana/config";
import { myCreatedTokens, type CreatedToken } from "@/lib/solana/registry";
import { useTokenIndex } from "@/lib/token-index";
import { fetchLaunchedMints } from "@/lib/solana/launched";
import { useReadonlyProgram } from "@/lib/solana/use-program";
import { useHoldings } from "@/lib/solana/use-holdings";
import { CreatorFeesPanel } from "@/components/profile/creator-fees-panel";
import { useNftPortfolio } from "@/components/nft/use-nft-portfolio";
import { SCOPE } from "@/lib/scope";
import { Avatar } from "@/components/feed/avatar";
import { tone } from "@/components/market/attention-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Figure, Rolling, RollingUsd } from "@/components/ui/figure";
import { usd } from "@/lib/format";
import { RefreshButton } from "@/components/ui/refresh-button";
import { syncRegistry } from "@/lib/solana/registry";

export function ProfileView() {
  const router = useRouter();
  const { connected, address, shortAddress } = useWallet();
  const [walletOpen, setWalletOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pfp, setPfp] = useState<string | null>(null);
  const [selectedNft, setSelectedNft] = useState<NftCardData | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const solBalance = useSolBalance();
  const usdcBalance = useTokenBalance(USDC_MINT);
  const ownedOnchain = useOwnedNfts();
  // Real balances priced off the live curves. The mock this replaced derived
  // holdings from the wallet address, so every wallet saw a stable, plausible
  // portfolio it did not own.
  // Bumped after a claim lands so the balances re-read rather than showing a
  // figure the creator has just withdrawn.
  const [holdingsNonce, setHoldingsNonce] = useState(0);
  const {
    holdings,
    totalUsd,
    claimable,
    claimableLamports,
    loaded: holdingsLoaded,
  } = useHoldings(holdingsNonce);
  // Read from the Verification PDA. This line previously reported a mock
  // handle, i.e. told a wallet it was verified as someone it isn't.
  const nftPortfolio = useNftPortfolio();

  // Tokens actually launched from this browser, merged with live on-chain
  // market caps. The handle↔mint mapping only exists in the local registry
  // (a bare SPL mint carries no handle on-chain), so this is the source of
  // truth for "what did I create" — not the mock portfolio.
  const { tokens: indexed } = useTokenIndex();
  const readonlyProgram = useReadonlyProgram();
  const [launched, setLaunched] = useState<CreatedToken[]>([]);
  // Mints that exist under any launch mechanism, not just bonding curves.
  const [launchedMints, setLaunchedMints] = useState<Set<string>>(() => new Set());
  const [launchNonce, setLaunchNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const t = address ? await myCreatedTokens(address) : [];
      if (!cancelled) setLaunched(t);
    })();
    return () => {
      cancelled = true;
    };
  }, [address, launchNonce]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const mints = await fetchLaunchedMints(readonlyProgram).catch(() => new Set<string>());
      if (!cancelled) setLaunchedMints(mints);
    })();
    return () => {
      cancelled = true;
    };
  }, [readonlyProgram, launchNonce]);

  /** Re-read the profile's on-chain halves together. */
  async function refreshProfile() {
    nftPortfolio.refresh();
    setLaunchNonce((n) => n + 1);
    await syncRegistry(true);
  }
  const created = useMemo(() => {
    return launched.map((t) => {
      const entry = indexed.find((i) => i.handle === t.handle);
      return {
        handle: t.handle,
        mint: t.mint,
        name: t.name ?? t.handle,
        image: entry?.image,
        // Market cap only exists for a bonding curve; the other mechanisms
        // price differently and this panel doesn't try to.
        marketCap: entry?.marketCap ?? 0,
        // Liveness comes from the mint existing under *any* mechanism, not
        // from the bonding-curve index. A revenue, conviction or Dutch launch
        // has no BondingCurve account and used to read PENDING forever.
        live: launchedMints.has(t.mint),
      };
    });
  }, [launched, indexed, launchedMints]);

  // Opt-in profile picture, persisted per wallet address (client-only). Loaded on
  // address change via adjust-state-on-prop-change (no setState-in-effect).
  const [pfpFor, setPfpFor] = useState<string | null>(null);
  if (address !== pfpFor) {
    setPfpFor(address);
    setPfp(address ? window.localStorage.getItem(`af.pfp.${address}`) : null);
  }

  function copyAddress() {
    if (!address) return;
    navigator.clipboard
      ?.writeText(address)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => undefined);
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !address) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      setPfp(url);
      window.localStorage.setItem(`af.pfp.${address}`, url);
    };
    reader.readAsDataURL(file);
  }

  if (!connected) {
    return (
      <main className="grid min-h-[70vh] content-center px-4 lg:px-6.5">
        <h1 className="max-w-[16ch] text-[clamp(38px,5.4vw,72px)] font-semibold tracking-[-0.035em]">
          Connect a wallet to see your portfolio.
        </h1>
        <Button variant="go" className="mt-7 w-fit" onClick={() => setWalletOpen(true)}>
          Connect wallet
        </Button>
        <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
      </main>
    );
  }

  // Real on-chain NFTs once connected, never masked with mock data.
  const nftCollection = ownedOnchain.data;
  const verification = nftPortfolio.data?.verification;
  const ranked = [...holdings].sort((a, b) => b.valueUsd - a.valueUsd);
  // A sliver nobody could read or press is left to the table underneath.
  const bar = totalUsd > 0 ? ranked.filter((h) => h.valueUsd / totalUsd >= 0.03) : [];

  return (
    <div>
      <main className="px-4 pt-4 pb-10 lg:px-6.5 lg:pt-6.5">
        <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
          <h1 className="text-[clamp(44px,7vw,92px)] leading-none font-semibold tracking-[-0.04em]">
            <span className="sr-only">Portfolio value: </span>
            {holdingsLoaded ? <RollingUsd value={totalUsd} /> : <span className="text-dim">Reading…</span>}
            <span aria-hidden className="mt-2.5 block text-[15px] leading-normal font-normal tracking-normal text-dim">
              in attention tokens
            </span>
          </h1>
          <div className="flex flex-wrap items-end gap-x-9 gap-y-3.5">
            <Figure value={solBalance != null ? <Rolling value={solBalance} decimals={2} /> : "…"} label="SOL in wallet" />
            <Figure value={usdcBalance != null ? `$${usdcBalance.toFixed(2)}` : "…"} label="USDC" />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="group relative size-12 shrink-0 overflow-hidden rounded-full bg-raised"
                aria-label="Change your picture"
              >
                {pfp ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={pfp} alt="" className="size-full object-cover" />
                ) : (
                  <span className="grid size-full place-items-center font-semibold">{address?.slice(0, 2)}</span>
                )}
                <span className="absolute inset-0 grid place-items-center bg-black/60 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                  <Camera className="size-4" />
                </span>
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickFile} />
              <div>
                <button
                  type="button"
                  onClick={copyAddress}
                  title="Copy the address"
                  className="block text-[17px] font-semibold underline decoration-line underline-offset-4 hover:decoration-signal"
                >
                  {copied ? "Copied" : shortAddress}
                </button>
                <span className="mt-0.5 flex items-center gap-1.5 text-[14px] text-dim">
                  {nftPortfolio.status === "loading" ? (
                    "Checking verification…"
                  ) : verification ? (
                    <>
                      <BadgeCheck aria-hidden className="size-4 text-ink" />
                      verified as @{verification.handle}
                    </>
                  ) : SCOPE.tokens ? (
                    <Link href="/launch" className="underline decoration-line underline-offset-4 hover:text-ink">
                      Verify your X account
                    </Link>
                  ) : (
                    "X account not verified"
                  )}
                </span>
              </div>
            </div>
          </div>
        </header>

        {bar.length > 1 && (
          <div className="mt-7 flex h-[150px]">
            {bar.map((h, i) => {
              const { bg, ink } = tone(i * 2.4, 12);
              return (
                <Link
                  key={h.mint}
                  href={`/token/${h.handle}`}
                  style={{ flexGrow: h.valueUsd, background: bg, color: ink }}
                  className="flex min-w-0 basis-0 flex-col justify-between overflow-hidden border-r border-matte px-3.5 py-3 whitespace-nowrap last:border-r-0 focus-visible:-outline-offset-4"
                >
                  <b className="text-[17px] font-semibold tracking-[-0.02em] font-stretch-[88%] sm:text-[22px]">{h.handle}</b>
                  <span>{((h.valueUsd / totalUsd) * 100).toFixed(0)}%</span>
                </Link>
              );
            })}
          </div>
        )}

        {!holdingsLoaded ? (
          <p className="mt-7 text-dim">Reading balances…</p>
        ) : ranked.length === 0 ? (
          <div className="mt-7">
            <p className="text-dim">
              {SCOPE.tokens ? "No tokens yet. Buy one and it shows up here." : "This wallet holds no tokens launched here."}
            </p>
            {SCOPE.tokens && (
              <Link href="/discover" className={cn(buttonVariants({ variant: "go" }), "mt-4")}>
                Open the market
              </Link>
            )}
          </div>
        ) : (
          <table className="mt-5 w-full">
            <thead className="text-[14px] text-dim">
              <tr>
                <th className="py-2.5 text-left font-normal">Token</th>
                <th className="py-2.5 pl-4 text-right font-normal max-sm:hidden">Amount</th>
                {/* What the position costs to sell in one go, not a price
                    change: there's no history here to report one from. */}
                <th className="py-2.5 pl-4 text-right font-normal">Cost to exit</th>
                <th className="py-2.5 pl-4 text-right font-normal">Value</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((h) => {
                const entry = indexed.find((t) => t.handle === h.handle);
                return (
                  <tr
                    key={h.mint}
                    onClick={() => router.push(`/token/${h.handle}`)}
                    className="cursor-pointer border-t border-[#1c1c1c] transition-colors hover:bg-surface"
                  >
                    <td className="py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar handle={h.handle} image={entry?.image} className="size-9" />
                        <div className="min-w-0">
                          <Link
                            href={`/token/${h.handle}`}
                            onClick={(e) => e.stopPropagation()}
                            className="block truncate text-[17px] font-semibold"
                          >
                            {h.handle}
                          </Link>
                          <div className="text-[14px] text-dim">
                            {/* A value you can't currently realise is a
                                different thing from a value. */}
                            {h.stranded
                              ? "Can’t be sold until someone creates its pool"
                              : h.graduated
                                ? "On its own pool"
                                : "On the bonding curve"}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pl-4 text-right whitespace-nowrap text-dim max-sm:hidden">
                      {h.amount.toLocaleString("en-US", { maximumFractionDigits: 0 })} {h.symbol}
                    </td>
                    <td className="py-3 pl-4 text-right whitespace-nowrap text-dim">
                      {h.stranded ? "Locked" : `${h.slippage >= 0.001 ? "\u2212" : ""}${(h.slippage * 100).toFixed(1)}%`}
                    </td>
                    <td className="py-3 pl-4 text-right font-semibold whitespace-nowrap">{usd(h.valueUsd)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* The total and the button that releases it belong together. */}
        {(created.length > 0 || claimable.length > 0) && (
          <CreatorFeesPanel
            claims={claimable}
            totalLamports={claimableLamports}
            verified={Boolean(verification)}
            loaded={holdingsLoaded}
            created={created}
            onClaimed={() => setHoldingsNonce((n) => n + 1)}
          />
        )}

        <Section title="Tokens you launched">
          {created.length === 0 ? (
            <div>
              <p className="text-dim">None yet.</p>
              {SCOPE.tokens && (
                <Link href="/launch" className={cn(buttonVariants(), "mt-4")}>
                  Launch a token
                </Link>
              )}
            </div>
          ) : (
            <ul>
              {created.map((c) => (
                <li key={c.handle} className="flex items-center gap-3 border-t border-[#1c1c1c] py-3 first:border-t-0">
                  <Avatar handle={c.handle} image={c.image} className="size-9" />
                  <div className="min-w-0">
                    <Link href={`/token/${c.handle}`} className="block truncate text-[17px] font-semibold hover:underline">
                      {c.handle}
                    </Link>
                    <div className="truncate text-[14px] text-dim">{c.name}</div>
                  </div>
                  <span className="ml-auto text-right">
                    {!c.live ? (
                      <span className="text-dim">Not confirmed yet</span>
                    ) : c.marketCap > 0 ? (
                      <>
                        {usd(c.marketCap)}
                        <span className="block text-[14px] text-dim">market cap</span>
                      </>
                    ) : (
                      "Live"
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {/* NFTs — the actual issued assets. Outside the current scope (lib/scope.ts). */}
        {SCOPE.nft && (
        <Section title="Your NFTs" action={<RefreshButton onRefresh={refreshProfile} />}>
          {ownedOnchain.status === "loading" ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="aspect-3/4 animate-pulse rounded-sm bg-raised" />
              ))}
            </div>
          ) : ownedOnchain.status === "error" ? (
            <p className="text-[14px] text-noise">
              Couldn&apos;t reach the chain to load your NFTs. Check your connection and reload.
            </p>
          ) : nftCollection.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {nftCollection.map((d, i) => (
                <NftCard key={i} data={d} onClick={() => setSelectedNft(d)} />
              ))}
            </div>
          ) : (
            <p className="text-[14px] text-dim">
              No NFTs yet. Verify your handle or mint a perk to start.
            </p>
          )}
          <Link
            href="/nft"
            className="mt-4 inline-flex items-center gap-1.5 text-[14px] font-semibold text-signal hover:underline"
          >
            Manage NFTs and auctions
          </Link>
        </Section>
        )}
      </main>

      <Footer />
      <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
      {SCOPE.nft && <NftLanyard data={selectedNft} onClose={() => setSelectedNft(null)} />}
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  /** Optional control (e.g. refresh) pinned to the right of the heading. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-9">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-[24px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
