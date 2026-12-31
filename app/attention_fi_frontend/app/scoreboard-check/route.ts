// Test copy only: scores the same assets on news coverage during the build and
// prints the result, so it can be compared with Wikipedia in the build log.
import { ASSETS, readPrices, readViews } from "@/lib/scoreboard-data";
import { addDays, compare, scoreDays, tradingDays, type Rate, type ScoredDay } from "@/lib/scoreboard";

export const dynamic = "force-static";

const QUERIES: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana (crypto OR blockchain OR token)",
  DOGE: "dogecoin",
  ADA: "cardano",
  NVDA: "nvidia",
  TSLA: "tesla",
  AAPL: "apple (iphone OR shares OR stock)",
  META: '(facebook OR "meta platforms")',
  COIN: "coinbase",
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Articles a day, corrected for how much news GDELT read that day. */
async function readNews(query: string): Promise<Map<string, number>> {
  const q = new URLSearchParams({
    query: `${query} sourcelang:english`,
    mode: "timelinevolraw",
    format: "json",
    timespan: "1y",
  });
  let last = "";
  for (let i = 0; i < 4; i++) {
    await wait(i === 0 ? 7000 : 15000);
    try {
      const res = await fetch(`https://api.gdeltproject.org/api/v2/doc/doc?${q}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(60000),
      });
      const text = await res.text();
      if (res.ok && text.trimStart().startsWith("{")) {
        const data = (JSON.parse(text) as { timeline?: { data: { date: string; value: number; norm?: number }[] }[] })
          .timeline?.[0]?.data;
        if (data?.length) {
          const norms = data.map((d) => d.norm ?? 0).filter((n) => n > 0).sort((a, b) => a - b);
          const usual = norms[norms.length >> 1] ?? 0;
          const byDay = new Map<string, { v: number; n: number }>();
          for (const d of data) {
            const day = `${d.date.slice(0, 4)}-${d.date.slice(4, 6)}-${d.date.slice(6, 8)}`;
            const at = byDay.get(day) ?? { v: 0, n: 0 };
            byDay.set(day, { v: at.v + d.value, n: at.n + (d.norm ?? 0) });
          }
          // Which days the archive lacks, or barely covered, as ranges.
          const all = [...byDay.keys()].sort();
          const gaps: string[] = [];
          for (let d = all[0]!, start = ""; d <= all.at(-1)!; d = addDays(d, 1)) {
            const thin = (byDay.get(d)?.n ?? 0) <= usual * 0.3;
            if (thin && !start) start = d;
            if (!thin && start) {
              gaps.push(`${start}..${addDays(d, -1)}`);
              start = "";
            }
            if (thin && d === all.at(-1)) gaps.push(`${start}..${d}`);
          }
          console.log(`SN gaps ${query.split(" ")[0]} have=${all.length} ${all[0]}..${all.at(-1)} missing ${gaps.join(" ")}`);
          return new Map(
            // A day GDELT barely ran is missing, not quiet.
            [...byDay].flatMap(([day, d]) => (d.n > usual * 0.3 ? [[day, (d.v * usual) / d.n] as const] : [])),
          );
        }
      }
      last = `${res.status} ${text.slice(0, 90).replace(/\s+/g, " ")}`;
    } catch (e) {
      last = `${String(e)} ${String((e as { cause?: { code?: string; message?: string } }).cause?.code ?? (e as { cause?: { message?: string } }).cause?.message ?? "")}`.slice(0, 140);
    }
  }
  throw new Error(last);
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
  // One project's build is enough; the second would only add load on GDELT.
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
      const counts = await readNews(QUERIES[asset.symbol]!);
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
  console.log(`SN span ${dates[0]} ${dates.at(-1)} scored=${news.length}`);
  summary("MAIN news, second day", news);
  summary("side news, next day", newsNext);
  summary("wiki, second day", wiki);
  summary("wiki, next day", wikiNext);
  return new Response("ok");
}
