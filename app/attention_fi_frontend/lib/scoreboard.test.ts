// Run with `npm test`. Uses Node's own test runner, so there is nothing to install.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  compare,
  recordOf,
  SCORE_CAP,
  scoreDays,
  tradingDays,
  verdictOf,
  type AssetSeries,
  type PriceDay,
} from "./scoreboard";

/** A repeatable stand-in for randomness, so a failure can be reproduced. */
function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  };
}

function make(days: number, opts: Partial<AssetSeries> = {}, seed = 7): AssetSeries {
  const rnd = noise(seed);
  const start = "2026-01-05"; // a Monday
  const prices: PriceDay[] = [];
  const views = new Map<string, number>();
  let close = 100;
  for (let i = -40; i < days; i++) {
    const date = addDays(start, i);
    const weekend = [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    views.set(date, Math.round((weekend ? 600 : 1000) * (1 + rnd() * 0.2)));
    if (i < 0) continue;
    close *= 1 + rnd() * 0.04;
    prices.push({ date, close, trades: 500 });
  }
  return { symbol: "TEST", prices, views, weekdaysOnly: false, ...opts };
}

test("a spike in views with a still price reads as loud, not priced", () => {
  const s = make(60);
  const last = s.prices.at(-1)!;
  last.close = s.prices.at(-2)!.close;
  (s.views as Map<string, number>).set(last.date, 9000);
  const r = scoreDays(s).at(-1)!;
  assert.equal(r.date, last.date);
  assert.equal(r.verdict, "loud-not-priced");
  assert.ok(r.attention > 2 && r.move < 0 && r.gap > r.attention);
  assert.equal(r.outcome, null);
});

test("scores never look ahead", () => {
  const full = make(80);
  const cut: AssetSeries = {
    ...full,
    prices: full.prices.slice(0, 60),
    views: new Map([...full.views].filter(([d]) => d <= full.prices[59]!.date)),
  };
  const strip = (d: ReturnType<typeof scoreDays>[number]) => ({ ...d, outcome: null });
  const a = scoreDays(cut).map(strip);
  const b = scoreDays(full).slice(0, a.length).map(strip);
  assert.ok(a.length > 20);
  assert.deepEqual(a, b);
});

test("a call is judged on the second trading day after its reading", () => {
  const s = make(60);
  const scored = scoreDays(s);
  const first = scored[0]!;
  const at = s.prices.findIndex((p) => p.date === first.date);
  assert.equal(first.outcome!.date, s.prices[at + 2]!.date);
  assert.equal(first.outcome!.change, s.prices[at + 2]!.close / s.prices[at + 1]!.close - 1);
  assert.equal(first.outcome!.moved, Math.abs(first.outcome!.change) > first.usualMove);
  assert.equal(scored.filter((d) => d.outcome === null).length, 2);
});

test("a quieter weekend is not read as attention falling", () => {
  const s = make(90);
  const weekend = scoreDays(s).filter((d) => [0, 6].includes(new Date(`${d.date}T00:00:00Z`).getUTCDay()));
  const avg = weekend.reduce((a, d) => a + d.attention, 0) / weekend.length;
  assert.ok(weekend.length > 10);
  assert.ok(Math.abs(avg) < 0.6, `average weekend score ${avg}`);
});

test("a fading asset is never called loud with fewer views than usual", () => {
  const s = make(120);
  const views = s.views as Map<string, number>;
  let left = 1;
  for (const [d, v] of views) {
    left *= 0.985;
    views.set(d, Math.round(v * left * 20));
  }
  const days = scoreDays(s);
  assert.ok(days.length > 60);
  for (const d of days) if (d.attention >= 1) assert.ok(d.views > d.usualViews * 1.09, `${d.date} ${d.views} of ${d.usualViews}`);
});

test("a call's price move is never bigger than the usual move shown beside it", () => {
  for (let seed = 1; seed <= 5; seed++) {
    for (const d of scoreDays(make(150, {}, seed))) {
      assert.equal(d.move <= 0, Math.abs(d.change) <= d.usualMove);
      if (d.verdict === "loud-not-priced") assert.ok(Math.abs(d.change) <= d.usualMove);
    }
  }
});

test("stocks skip weekends and days the market was shut", () => {
  const s = make(60, { weekdaysOnly: true });
  const holiday = s.prices.find((p) => p.date === "2026-02-16")!;
  holiday.trades = 3;
  const days = tradingDays(s).map((p) => p.date);
  assert.ok(!days.includes("2026-02-16"));
  assert.ok(days.includes("2026-02-17"));
  assert.ok(!days.includes("2026-02-14"));
});

test("a missing day of views is left out, never filled in", () => {
  const s = make(60);
  const gone = s.prices[50]!.date;
  (s.views as Map<string, number>).delete(gone);
  const dates = scoreDays(s).map((d) => d.date);
  assert.ok(!dates.includes(gone));
  assert.ok(!dates.includes(addDays(gone, 7)));
});

test("scores stay inside the cap", () => {
  const s = make(60);
  (s.views as Map<string, number>).set(s.prices.at(-1)!.date, 5_000_000);
  assert.equal(scoreDays(s).at(-1)!.attention, SCORE_CAP);
});

test("the four readings", () => {
  assert.equal(verdictOf(1.5, -0.2), "loud-not-priced");
  assert.equal(verdictOf(1.5, 0.4), "loud-and-priced");
  assert.equal(verdictOf(0.2, 1.4), "moved-quietly");
  assert.equal(verdictOf(0.2, 0.4), "quiet");
});

test("a record claims nothing from a handful of calls, or from a small difference", () => {
  assert.equal(compare({ calls: 12, hits: 12 }, { calls: 500, hits: 250 }), "too-few");
  assert.equal(compare({ calls: 40, hits: 22 }, { calls: 500, hits: 250 }), "unclear");
  assert.equal(compare({ calls: 100, hits: 70 }, { calls: 500, hits: 250 }), "better");
  assert.equal(compare({ calls: 100, hits: 30 }, { calls: 500, hits: 250 }), "worse");
});

test("random data shows no edge", () => {
  const days = Array.from({ length: 10 }, (_, i) => scoreDays(make(200, {}, i + 1))).flat();
  const r = recordOf(days);
  assert.equal(r.loud.calls + r.quietPrice.calls, days.filter((d) => d.outcome && d.move <= 0).length);
  assert.ok(r.loud.calls > 30);
  assert.notEqual(r.against.quietPrice, "better");
});
