import assert from "node:assert/strict";
import { test } from "node:test";
import { callsByMonth, callState, lastGaps } from "@/components/scoreboard/series";
import type { ScoredDay } from "@/lib/scoreboard";

const day = (date: string, over: Partial<ScoredDay> = {}): ScoredDay => ({
  symbol: "BTC",
  date,
  attention: 1.5,
  move: -0.5,
  gap: 2,
  verdict: "loud-not-priced",
  views: 200,
  usualViews: 100,
  change: 0.01,
  usualMove: 0.02,
  outcome: { date, change: 0.03, moved: true },
  ...over,
});
const still = { outcome: { date: "", change: 0, moved: false } };

test("the last days end on the last reading and keep closed days as spaces", () => {
  const bars = lastGaps(
    [day("2026-12-01"), day("2026-12-25"), day("2026-12-28", { verdict: "quiet", gap: -1 }), day("2026-12-28", { symbol: "ETH" })],
    "BTC",
    "2026-12-28",
    7,
  );
  const shared = { attention: 1.5, move: -0.5, views: 2, change: 0.01 };
  assert.deepEqual(bars, [
    { date: "2026-12-25", day: 3, gap: 2, verdict: "loud-not-priced", call: true, ...shared },
    { date: "2026-12-28", day: 6, gap: -1, verdict: "quiet", call: false, ...shared },
  ]);
});

test("every call lands in one month, empty months stay, and the year turns", () => {
  const calls = [day("2027-01-02", { outcome: null }), day("2026-11-20", still), day("2026-11-25"), day("2026-11-03", still)];
  const months = callsByMonth(calls);
  assert.deepEqual(months.map((m) => m.month), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(months.map((m) => m.calls.length), [3, 0, 1]);
  assert.deepEqual(months[0]!.calls.map((c) => c.date), ["2026-11-25", "2026-11-03", "2026-11-20"]);
  assert.deepEqual(months.flatMap((m) => m.calls.map(callState)), ["moved", "still", "still", "open"]);
  assert.deepEqual(callsByMonth([]), []);
});
