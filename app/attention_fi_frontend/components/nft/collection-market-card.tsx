"use client";

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { cn } from "@/lib/utils";
import { NftCardFace } from "@/components/nft/nft-card";
import { CollectionDeck, deckCard } from "@/components/nft/collection-deck";
import { useReadonlyProgram } from "@/lib/solana/use-program";
import {
  collectionPrice,
  fetchCollectionAssets,
  type CollectionAuctionData,
  type OwnedAsset,
} from "@/lib/solana/nft-data";

const sol = (l: bigint) => (Number(l) / 1e9).toFixed(3);
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * A collection for sale, shown as the deck it actually is.
 *
 * This used to be a flat row with a generic layers glyph and a piece count,
 * while the owner's shelf showed the same collection as fanned artwork. The
 * buyer — the one person who has to decide whether the set is worth 15 SOL —
 * got the version with no pictures in it. Now both screens render the same
 * object, and the contents are one tap away rather than invisible.
 *
 * Members load only when the deck is opened. A market page may carry a dozen
 * listings and each collection is a separate multi-account read, so fetching
 * them all upfront would make the page cost scale with inventory nobody has
 * looked at yet.
 */
export function CollectionMarketCard({
  listing,
  now,
  mine,
  promoted,
  onBuy,
  onDelist,
  onPromote,
}: {
  listing: CollectionAuctionData;
  now: number;
  mine: boolean;
  promoted?: boolean;
  onBuy: (c: CollectionAuctionData) => void;
  onDelist: (c: CollectionAuctionData) => void;
  onPromote?: (() => void) | undefined;
}) {
  const readProgram = useReadonlyProgram();
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<OwnedAsset[] | null>(null);

  useEffect(() => {
    if (!open || members !== null) return;
    let cancelled = false;
    void (async () => {
      const list = await fetchCollectionAssets(
        readProgram,
        new PublicKey(listing.collection),
      ).catch(() => []);
      if (!cancelled) setMembers(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, members, readProgram, listing.collection]);

  const price = collectionPrice(listing, now);
  const declining = listing.startPrice !== listing.floorPrice;
  const secondsLeft =
    listing.duration === 0 ? null : listing.startTime + listing.duration - Math.floor(now / 1000);

  return (
    <div className="bg-surface p-4">
      <div className="flex flex-wrap items-start gap-4">
        <CollectionDeck
          name={listing.name}
          size={listing.size}
          // Null until opened, which the deck renders as its loading state —
          // honest, since we genuinely don't know the contents yet.
          members={open ? members : null}
          open={open}
          onToggle={() => setOpen((o) => !o)}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[15px] font-semibold">{listing.name}</span>
            {promoted && (
              <span className="shrink-0 bg-surface px-1.5 py-0.5 text-[13px] font-semibold text-signal">
                Promoted
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[13px] text-dim">
            {listing.size} {listing.size === 1 ? "piece" : "pieces"} ·{" "}
            {short(listing.collection)}
          </div>
          <div className="mt-1 text-[13px] text-dim">
            {listing.duration === 0
              ? "No deadline"
              : secondsLeft !== null && secondsLeft > 0
                ? `${Math.floor(secondsLeft / 3600)}h left`
                : "ending"}
            {declining ? " · price falling" : ""}
            {" · "}
            <button
              onClick={() => setOpen((o) => !o)}
              className="text-signal transition-colors hover:underline"
            >
              {open ? "hide contents" : "see what's inside"}
            </button>
          </div>
        </div>

        <div className="text-right">
          <div className="text-[13px] text-dim">Price</div>
          <div className="text-[18px] font-semibold tabular-nums text-signal">
            {sol(price)}
          </div>
        </div>

        {mine ? (
          <div className="flex flex-col gap-1.5">
            <button
              onClick={() => onDelist(listing)}
              className="rounded-sm border border-noise/40 px-4 py-2 text-[14px] font-semibold text-noise"
            >
              Delist
            </button>
            {onPromote && (
              <button
                onClick={onPromote}
                className="rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors bg-raised text-ink hover:bg-line"
              >
                {promoted ? "Extend" : "Promote"}
              </button>
            )}
          </div>
        ) : (
          <button
            onClick={() => onBuy(listing)}
            className="rounded-full bg-signal px-5 py-2.5 text-[14px] font-semibold text-matte"
          >
            Buy set
          </button>
        )}
      </div>

      {open && (
        <div className="mt-4 border-t border-line pt-4">
          {members === null ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: Math.min(4, listing.size || 3) }, (_, i) => (
                <div key={i} className="af-skeleton aspect-3/4 rounded-xl" />
              ))}
            </div>
          ) : members.length === 0 ? (
            <p className="text-[14px] text-dim">
              This set is empty — buying it transfers authority over a collection with nothing
              in it.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {members.map((m) => (
                  <div key={m.asset} className="flex flex-col gap-1.5">
                    <NftCardFace
                      data={deckCard(m, { name: listing.name, size: listing.size })}
                    />
                    <span className="truncate text-center text-[13px] text-dim">
                      {m.name}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-dim">
                Buying the set transfers the collection&apos;s update authority, and with it every
                piece above — no asset changes hands individually.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Page size for the market list. */
export const COLLECTIONS_PER_PAGE = 6;

/**
 * Pager for the collection market.
 *
 * Each card can expand into a multi-account read, so an unbounded list makes
 * the page cost grow with inventory rather than with what anyone is looking
 * at. A page also gives promoted placement something to be at the top *of* —
 * paid position means little on a list that never ends.
 */
export function MarketPager({
  page,
  pages,
  onPage,
  className,
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
  className?: string;
}) {
  if (pages <= 1) return null;
  return (
    <div className={cn("flex items-center justify-center gap-2", className)}>
      <button
        onClick={() => onPage(Math.max(0, page - 1))}
        disabled={page === 0}
        className="rounded-sm border border-line px-3 py-1.5 text-[13px] text-dim transition-colors hover:border-signal/40 hover:text-signal disabled:cursor-not-allowed disabled:opacity-30"
      >
        ← PREV
      </button>
      <span className="text-[13px] text-dim">
        {page + 1} / {pages}
      </span>
      <button
        onClick={() => onPage(Math.min(pages - 1, page + 1))}
        disabled={page >= pages - 1}
        className="rounded-sm border border-line px-3 py-1.5 text-[13px] text-dim transition-colors hover:border-signal/40 hover:text-signal disabled:cursor-not-allowed disabled:opacity-30"
      >
        Next
      </button>
    </div>
  );
}
