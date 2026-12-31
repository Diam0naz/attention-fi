// Test copy only: scores the same assets on news coverage during the build and
// prints the result, so it can be compared with Wikipedia in the build log.
import { ASSETS, readPrices, readViews } from "@/lib/scoreboard-data";
import { addDays, compare, scoreDays, tradingDays, type Rate, type ScoredDay } from "@/lib/scoreboard";

export const dynamic = "force-static";

/** One plain word each. Hacker News search has no OR, and "meta" is a common word there. */
const QUERIES: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  DOGE: "dogecoin",
  ADA: "cardano",
  NVDA: "nvidia",
  TSLA: "tesla",
  AAPL: "apple",
  META: "facebook",
  COIN: "coinbase",
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let requests = 0;

/** Posts and comments that hold the word, by UTC day, on Hacker News. */
async function readNews(query: string, from: string, to: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) out.set(d, 0);
  const epoch = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000;

  async function span(start: number, end: number): Promise<void> {
    const q = new URLSearchParams({
      query: `"${query}"`,
      advancedSyntax: "true",
      typoTolerance: "false",
      tags: "(story,comment)",
      numericFilters: `created_at_i>=${start},created_at_i<${end}`,
      hitsPerPage: "1000",
      attributesToRetrieve: "created_at_i",
      attributesToHighlight: "",
    });
    let last = "";
    for (let i = 0; i < 4; i++) {
      try {
        requests++;
        const res = await fetch(`https://hn.algolia.com/api/v1/search_by_date?${q}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          const data = (await res.json()) as { nbHits: number; hits: { created_at_i: number }[] };
          if (data.nbHits > data.hits.length && end - start > 3600) {
            const mid = Math.floor((start + end) / 2);
            await span(start, mid);
            await span(mid, end);
            return;
          }
          for (const h of data.hits) {
            const day = new Date(h.created_at_i * 1000).toISOString().slice(0, 10);
            out.set(day, (out.get(day) ?? 0) + 1);
          }
          return;
        }
        last = `${res.status}`;
      } catch (e) {
        last = String(e).slice(0, 90);
      }
      await wait(3000 * (i + 1));
    }
    throw new Error(last);
  }

  const spans: [number, number][] = [];
  for (let t = epoch(from); t < epoch(addDays(to, 1)); t += 5 * 86400) spans.push([t, Math.min(t + 5 * 86400, epoch(addDays(to, 1)))]);
  // Four at a time is polite and still quick.
  for (let i = 0; i < spans.length; i += 4) await Promise.all(spans.slice(i, i + 4).map(([x, y]) => span(x, y)));
  return out;
}

const show = (r: Rate) => `${r.hits}/${r.calls} ${((100 * r.hits) / Math.max(1, r.calls)).toFixed(1)}%`;

function summary(label: string, days: readonly (ScoredDay & { hit: boolean | null })[]) {
  const settled = days.filter((d) => d.hit !== null);
  const rate = (xs: typeof settled): Rate => ({ calls: xs.length, hits: xs.filter((d) => d.hit).length });
  const loud = rate(settled.filter((d) => d.verdict === "loud-not-priced"));
  const calm = rate(settled.filter((d) => d.move <= 0 && d.verdict !== "loud-not-priced"));
  const big = rate(settled.filter((d) => d.move >= 1));
  console.log(`SN ${label}: loud ${show(loud)} | calm ${show(calm)} ${compare(loud, calm)} | afterBig ${show(big)} ${compare(loud, big)}`);
}

export async function GET() {
  // One project's build is enough; the second would only add load.
  if (process.env.VERCEL_URL?.startsWith("v1test")) return new Response("skipped");
  const to = addDays(new Date().toISOString().slice(0, 10), -1);
  const from = addDays(to, -360);
  const news: (ScoredDay & { hit: boolean | null })[] = [];
  const newsNext: typeof news = [];
  const wiki: typeof news = [];
  const wikiNext: typeof news = [];

  for (const asset of ASSETS) {
    try {
      const prices = await readPrices(asset, from, to);
      const run = (views: Map<string, number>, a: typeof news, b: typeof news) => {
        const series = { symbol: asset.symbol, prices, views, weekdaysOnly: asset.stock };
        const days = tradingDays(series);
        const at = new Map(days.map((d, i) => [d.date, i]));
        const scored = scoreDays(series);
        for (const d of scored) {
          a.push({ ...d, hit: d.outcome?.moved ?? null });
          const i = at.get(d.date)!;
          const next = days[i + 1];
          b.push({ ...d, hit: next ? Math.abs(next.close / days[i]!.close - 1) > d.usualMove : null });
        }
        return scored;
      };
      const pageViews = await readViews(asset.article, from, to);
      run(pageViews, wiki, wikiNext);
      const counts = await readNews(QUERIES[asset.symbol]!, from, to);
      const scored = run(counts, news, newsNext);
      const l = scored.at(-1);
      console.log(
        `SN ${asset.symbol} days=${counts.size} scored=${scored.length} calls=${scored.filter((d) => d.verdict === "loud-not-priced").length} last=${l?.date} articles=${l?.views.toFixed(0)} usual=${l?.usualViews.toFixed(0)} att=${l?.attention.toFixed(2)} ${l?.verdict}`,
      );
    } catch (e) {
      console.log(`SN ${asset.symbol} FAILED ${String(e).slice(0, 160)}`);
    }
  }
  const dates = news.map((d) => d.date).sort();
  console.log(`SN requests=${requests} span ${dates[0]} ${dates.at(-1)} scored=${news.length}`);
  summary("MAIN hn, second day", news);
  summary("side hn, next day", newsNext);
  summary("wiki, second day", wiki);
  summary("wiki, next day", wikiNext);
  return new Response("ok");
}
