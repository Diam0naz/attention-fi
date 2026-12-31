"use client";

import { useEffect, useState } from "react";
import { fetchAllCurves, fetchGlobal, LAMPORTS_PER_SOL, marketCapSol, spotPriceSol, type CurveState } from "@/lib/solana/curve";
import { getReadonlyProgram } from "@/lib/solana/program";
import { allTokenHandles, handleToMint, launchedMeta, syncRegistry } from "@/lib/solana/registry";
import { solUsd } from "@/lib/solana/sol-usd";
import { ALL_TOKENS, tierFromMindshare, type Tier, type Token } from "@/lib/mock-data";
import type { MindshareSource } from "@/lib/mindshare-engine";

/**
 * The single read path for token listings. Merges live on-chain bonding
 * curves (one getProgramAccounts snapshot) over the curated mock catalog:
 * a handle with a launched curve gets its real market cap, tier and spot
 * price; everything else stays a "hypothetical" preview entry. Components
 * that render token lists should consume this — not ALL_TOKENS — so the
 * feed upgrades itself token-by-token as launches happen.
 */

export interface IndexedToken extends Token {
  /** true when a launched bonding curve backs this entry */
  live: boolean;
  /** true when a token exists for this handle, whether or not its curve could be read */
  launched?: boolean;
  /** SOL per whole token (live entries only) */
  spotSol?: number;
  /** mint address (live entries only) */
  mint?: string;
  /** SOL raised on the curve so far (live entries only) */
  raisedSol?: number;
  /** SOL the curve closes at (live entries only) */
  graduationSol?: number;
  /** true once the curve has filled and closed (live entries only) */
  graduated?: boolean;
  /**
   * Where this entry's mindshare came from. "engine" means a simulated value
   * for an illustrative handle; anything else was measured from a real social
   * source. Surfaced in the UI so the two are never conflated.
   */
  mindshareSource?: MindshareSource;
}

/** on-chain MindshareTier discriminants, in declaration order */
const TIER_BY_INDEX: Tier[] = ["New", "Emerging", "Top 100", "Top 10"];

const POLL_MS = 30_000;

interface IndexState {
  tokens: IndexedToken[];
  liveCount: number;
  loadedAt: number;
}

/** synchronous fallback so first paint never blanks */
function mockIndex(): IndexState {
  return {
    tokens: ALL_TOKENS.map((t) => ({ ...t, live: false })),
    liveCount: 0,
    loadedAt: 0,
  };
}

let cache: IndexState = mockIndex();
let inflight: Promise<IndexState> | null = null;
const listeners = new Set<(s: IndexState) => void>();

function titleCase(handle: string): string {
  return handle.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

interface MindshareEntry {
  mindshare: number;
  delta24h: number;
  rank: number;
  source: MindshareSource;
}

/** Live attention data from the mindshare service, keyed by handle. Empty on
 *  failure so the index falls back to the catalog's baseline mindshare. */
async function fetchMindshareMap(): Promise<Map<string, MindshareEntry>> {
  try {
    const res = await fetch("/api/mindshare");
    if (!res.ok) return new Map();
    const json = (await res.json()) as {
      tokens?: {
        handle: string;
        mindshare: number;
        delta24h: number;
        rank: number;
        source?: MindshareSource;
      }[];
    };
    const map = new Map<string, MindshareEntry>();
    for (const t of json.tokens ?? []) {
      map.set(t.handle.toLowerCase(), {
        mindshare: t.mindshare,
        delta24h: t.delta24h,
        rank: t.rank,
        source: t.source ?? "engine",
      });
    }
    return map;
  } catch {
    return new Map();
  }
}

function buildIndex(
  curves: CurveState[],
  decimals: number,
  graduationSol: number,
  mindshareMap: Map<string, MindshareEntry>,
): IndexState {
  const progress = (curve: CurveState) => ({
    raisedSol: Number(curve.realSolReserves) / LAMPORTS_PER_SOL,
    graduationSol,
    graduated: curve.complete,
  });
  const mintToHandle = new Map<string, string>();
  for (const handle of allTokenHandles()) {
    const mint = handleToMint(handle);
    if (mint) mintToHandle.set(mint.toBase58(), handle);
  }

  const liveByHandle = new Map<string, CurveState>();
  for (const curve of curves) {
    const handle = mintToHandle.get(curve.mint);
    if (handle) liveByHandle.set(handle, curve);
  }

  const seen = new Set<string>();
  const tokens: IndexedToken[] = [];

  for (const base of ALL_TOKENS) {
    const handle = base.handle.toLowerCase();
    seen.add(handle);
    const curve = liveByHandle.get(handle);
    if (!curve) {
      tokens.push({ ...base, live: false, launched: handleToMint(handle) !== null });
      continue;
    }
    tokens.push({
      ...base,
      live: true,
      mint: curve.mint,
      ...progress(curve),
      spotSol: spotPriceSol(curve, decimals),
      marketCap: Math.max(1, Math.round(marketCapSol(curve, decimals) * solUsd())),
      tier: TIER_BY_INDEX[curve.tier] ?? base.tier,
    });
  }

  // tokens launched from the UI that the curated catalog doesn't know yet
  for (const [handle, curve] of liveByHandle) {
    if (seen.has(handle)) continue;
    const mindshare = 0.08;
    const meta = launchedMeta(handle);
    tokens.push({
      rank: 0,
      handle,
      name: meta?.name || titleCase(handle),
      vertical: "Narrative",
      mindshare,
      marketCap: Math.max(1, Math.round(marketCapSol(curve, decimals) * solUsd())),
      delta24h: 0,
      tier: TIER_BY_INDEX[curve.tier] ?? tierFromMindshare(mindshare),
      verified: false,
      spark: [0.05, 0.06, 0.06, 0.07, 0.07, 0.08, 0.08, 0.08],
      image: meta?.image,
      live: true,
      mint: curve.mint,
      ...progress(curve),
      spotSol: spotPriceSol(curve, decimals),
    });
  }

  // Launched, but its curve wasn't in the snapshot: the read failed, or the
  // curve isn't on this network. Leaving it out would hide a token people hold.
  for (const handle of new Set(mintToHandle.values())) {
    if (seen.has(handle) || liveByHandle.has(handle)) continue;
    const meta = launchedMeta(handle);
    tokens.push({
      rank: 0,
      handle,
      name: meta?.name || titleCase(handle),
      vertical: "Narrative",
      mindshare: 0.08,
      marketCap: 0,
      delta24h: 0,
      tier: "New",
      verified: false,
      spark: [],
      image: meta?.image,
      live: false,
      launched: true,
      mint: handleToMint(handle)?.toBase58(),
    });
  }

  // Overlay live attention: the mindshare service is the source of truth for
  // mindshare / 24h delta (a token's price is on-chain, its attention is not).
  // For preview (non-live) tokens, re-derive the tier from live mindshare too.
  for (const t of tokens) {
    const entry = mindshareMap.get(t.handle.toLowerCase());
    if (!entry) continue;
    t.mindshare = entry.mindshare;
    t.delta24h = entry.delta24h;
    t.mindshareSource = entry.source;
    if (!t.live) t.tier = tierFromMindshare(entry.mindshare);
  }

  tokens.sort((a, b) => b.marketCap - a.marketCap);
  for (let i = 0; i < tokens.length; i++) tokens[i]!.rank = i + 1;

  return { tokens, liveCount: liveByHandle.size, loadedAt: Date.now() };
}

let globalOnce: ReturnType<typeof fetchGlobal> | null = null;

export function fetchTokenIndex(force = false): Promise<IndexState> {
  if (!force && Date.now() - cache.loadedAt < POLL_MS / 2) {
    return Promise.resolve(cache);
  }
  if (inflight) return inflight;
  inflight = (async () => {
    const program = getReadonlyProgram();
    globalOnce ??= fetchGlobal(program);
    const [curves, global, mindshareMap] = await Promise.all([
      fetchAllCurves(program),
      globalOnce,
      fetchMindshareMap(),
      // Without the server's list, a token launched in another browser has a
      // curve nobody here can put a name to.
      syncRegistry().catch(() => undefined),
    ]);
    // Rebuild when either source has data — live attention should upgrade the
    // feed even before any token is launched on-chain.
    if (curves.length > 0 || mindshareMap.size > 0) {
      cache = buildIndex(
        curves,
        global?.tokenDecimals ?? 6,
        Number(global?.graduationSol ?? 85_000_000_000n) / LAMPORTS_PER_SOL,
        mindshareMap,
      );
      for (const cb of listeners) cb(cache);
    }
    return cache;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * Live token index for list UIs. Returns the mock catalog synchronously on
 * first render, then upgrades in place once the chain snapshot arrives and
 * keeps polling while mounted. All mounted consumers share one fetch.
 */
export function useTokenIndex(): { tokens: IndexedToken[]; liveCount: number } {
  const [state, setState] = useState<IndexState>(cache);

  useEffect(() => {
    listeners.add(setState);
    void fetchTokenIndex();
    const timer = setInterval(() => void fetchTokenIndex(true), POLL_MS);
    return () => {
      listeners.delete(setState);
      clearInterval(timer);
    };
  }, []);

  return { tokens: state.tokens, liveCount: state.liveCount };
}
