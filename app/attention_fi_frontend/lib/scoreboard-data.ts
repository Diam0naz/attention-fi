import "server-only";
import { getPatiently, makeLine } from "@/lib/polite-fetch";
import { addDays, recordOf, scoreDays, type PriceDay, type ScoredDay, type TrackRecord } from "@/lib/scoreboard";
import { savedReadings, scoreboardDbConfigured } from "@/lib/scoreboard-db";

/**
 * Where the scoreboard's numbers come from. Both sources are public, need no
 * key, and already hold the history the score needs:
 *
 *   attention  Wikipedia's page view counts, people only, by UTC day
 *   price      Kraken's daily candles, by UTC day. Stocks are Kraken's xStocks
 *              tokens, so the price is the token's, not the exchange's.
 *
 * X isn't used. Its developer policy bars measuring X usage for commercial
 * purposes, and this page shouldn't rest on data the app could lose.
 *
 * When a source doesn't answer, the asset is listed without a reading. Nothing
 * is filled in.
 */

interface Asset {
  symbol: string;
  name: string;
  /** English Wikipedia article. Must be the title itself: views of a redirect aren't counted. */
  article: string;
  pair: string;
  stock: boolean;
}

export const ASSETS: readonly Asset[] = [
  { symbol: "BTC", name: "Bitcoin", article: "Bitcoin", pair: "XBTUSD", stock: false },
  { symbol: "ETH", name: "Ethereum", article: "Ethereum", pair: "ETHUSD", stock: false },
  { symbol: "SOL", name: "Solana", article: "Solana_(blockchain_platform)", pair: "SOLUSD", stock: false },
  { symbol: "DOGE", name: "Dogecoin", article: "Dogecoin", pair: "XDGUSD", stock: false },
  { symbol: "ADA", name: "Cardano", article: "Cardano_(blockchain_platform)", pair: "ADAUSD", stock: false },
  { symbol: "NVDA", name: "Nvidia", article: "Nvidia", pair: "NVDAxUSD", stock: true },
  { symbol: "TSLA", name: "Tesla", article: "Tesla,_Inc.", pair: "TSLAxUSD", stock: true },
  { symbol: "AAPL", name: "Apple", article: "Apple_Inc.", pair: "AAPLxUSD", stock: true },
  { symbol: "META", name: "Meta", article: "Meta_Platforms", pair: "METAxUSD", stock: true },
  { symbol: "COIN", name: "Coinbase", article: "Coinbase", pair: "COINxUSD", stock: true },
];

/** How far back to read: about six months of scored days after the baselines. */
const HISTORY_DAYS = 250;
/** Both sources change once a day, so a few hours old is current. */
const REVALIDATE_S = 3 * 3600;
const TIMEOUT_MS = 10_000;
/** Longest the page waits for its sources in all. An asset not read by then goes without a reading. */
const BUDGET_MS = 25_000;

/** One line for every visit this server is handling, since Wikimedia counts them together. */
const wikimedia = makeLine();

/**
 * Wikimedia asks every client to name itself and give a contact, and allows
 * far fewer requests from one that doesn't. SCOREBOARD_CONTACT is that
 * contact, a public address or page the operator chooses.
 */
function userAgent(): string {
  const contact = process.env.SCOREBOARD_CONTACT?.trim();
  return contact ? `attention-scoreboard/1.0 (${contact})` : "attention-scoreboard/1.0";
}

/**
 * The page may show numbers a few hours old. The daily log may not: a cached
 * answer is served once more after it expires, and that one could be a day
 * behind.
 */
type Freshness = "cached" | "fresh";

async function getJson(url: string, freshness: Freshness, deadline: number): Promise<unknown> {
  const res = await getPatiently(
    (timeLeft) =>
      fetch(url, {
        headers: { Accept: "application/json", "User-Agent": userAgent() },
        ...(freshness === "fresh" ? { cache: "no-store" as const } : { next: { revalidate: REVALIDATE_S } }),
        signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, timeLeft)),
      }),
    deadline,
  ).catch((e: unknown) => {
    throw new Error(`${new URL(url).host} ${e instanceof Error ? e.message : "failed"}`);
  });
  return res.json();
}

async function readViews(article: string, from: string, to: string, freshness: Freshness, deadline: number): Promise<Map<string, number>> {
  const day = (d: string) => `${d.replaceAll("-", "")}00`;
  const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(article)}/daily/${day(from)}/${day(to)}`;
  const json = (await wikimedia(() => getJson(url, freshness, deadline))) as { items?: { timestamp?: string; views?: number }[] };
  const out = new Map<string, number>();
  for (const { timestamp: t, views } of json.items ?? []) {
    if (t && typeof views === "number") out.set(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`, views);
  }
  if (out.size === 0) throw new Error("no views");
  return out;
}

async function readPrices(asset: Asset, from: string, to: string, freshness: Freshness, deadline: number): Promise<PriceDay[]> {
  const query = new URLSearchParams({ pair: asset.pair, interval: "1440" });
  if (asset.stock) query.set("asset_class", "tokenized_asset");
  const json = (await getJson(`https://api.kraken.com/0/public/OHLC?${query}`, freshness, deadline)) as {
    error?: string[];
    result?: Record<string, unknown>;
  };
  // Kraken answers 200 with an error list, and names the series its own way.
  if (json.error?.length) throw new Error(json.error[0]);
  const rows = Object.entries(json.result ?? {}).find(([k]) => k !== "last")?.[1];
  if (!Array.isArray(rows)) throw new Error("no candles");
  const out: PriceDay[] = [];
  for (const row of rows as [number, string, string, string, string, string, string, number][]) {
    const date = new Date(row[0] * 1000).toISOString().slice(0, 10);
    const close = Number(row[4]);
    // `to` is yesterday, which leaves out the candle still being drawn.
    if (date >= from && date <= to && close > 0) out.push({ date, close, trades: Number(row[7]) });
  }
  if (out.length === 0) throw new Error("no candles");
  return out;
}

export interface BoardRow {
  symbol: string;
  name: string;
  stock: boolean;
  /** Null when a source didn't answer or the asset has too little history. */
  latest: ScoredDay | null;
  /** Which source is missing, for the row that has no reading. */
  missing: "views" | "price" | "history" | null;
}

export interface Board {
  rows: BoardRow[];
  /** Loud, not priced calls, newest first. */
  calls: ScoredDay[];
  record: TrackRecord;
  /** First and last day scored for the record. Null when nothing could be read. */
  span: { from: string; to: string } | null;
  /** Every scored day behind the record, for the daily log. */
  days: ScoredDay[];
  /** Null when nothing is stored here, or the database didn't answer. */
  saved: SavedRecord | null;
}

/** The record made only of readings saved before the move they're judged on. */
export interface SavedRecord {
  readings: number;
  /** The first day saved. Null before the first one. */
  since: string | null;
  record: TrackRecord;
}

/** Every asset's row and scored days, straight from the sources. */
export async function readAssets(now: Date, freshness: Freshness): Promise<{ row: BoardRow; days: ScoredDay[] }[]> {
  const to = addDays(now.toISOString().slice(0, 10), -1);
  const from = addDays(to, -HISTORY_DAYS);
  const deadline = Date.now() + BUDGET_MS;

  return Promise.all(
    ASSETS.map(async (asset): Promise<{ row: BoardRow; days: ScoredDay[] }> => {
      const [views, prices] = await Promise.allSettled([
        readViews(asset.article, from, to, freshness, deadline),
        readPrices(asset, from, to, freshness, deadline),
      ]);
      const base = { symbol: asset.symbol, name: asset.name, stock: asset.stock };
      if (views.status === "rejected" || prices.status === "rejected") {
        const failed = [views, prices].flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));
        console.warn(`[scoreboard] ${asset.symbol}: ${failed.join("; ")}`);
        return { row: { ...base, latest: null, missing: views.status === "rejected" ? "views" : "price" }, days: [] };
      }
      const days = scoreDays({
        symbol: asset.symbol,
        prices: prices.value,
        views: views.value,
        weekdaysOnly: asset.stock,
      });
      // A reading from last week is history, not today's news.
      const latest = days.at(-1);
      const fresh = latest && latest.date >= addDays(to, -5) ? latest : null;
      return { row: { ...base, latest: fresh, missing: fresh ? null : "history" }, days };
    }),
  );
}

async function readSaved(): Promise<SavedRecord | null> {
  if (!scoreboardDbConfigured()) return null;
  try {
    const days = await savedReadings();
    return { readings: days.length, since: days[0]?.date ?? null, record: recordOf(days) };
  } catch (e) {
    console.warn(`[scoreboard] saved record: ${e instanceof Error ? e.message : "failed"}`);
    return null;
  }
}

export async function readBoard(now = new Date()): Promise<Board> {
  const [read, saved] = await Promise.all([readAssets(now, "cached"), readSaved()]);
  const days = read.flatMap((r) => r.days);
  const dates = days.map((d) => d.date).sort();
  return {
    rows: read
      .map((r) => r.row)
      .sort((a, b) => (b.latest?.gap ?? -Infinity) - (a.latest?.gap ?? -Infinity)),
    calls: days
      .filter((d) => d.verdict === "loud-not-priced")
      .sort((a, b) => b.date.localeCompare(a.date) || b.gap - a.gap),
    record: recordOf(days),
    span: dates.length ? { from: dates[0]!, to: dates.at(-1)! } : null,
    days,
    saved,
  };
}
