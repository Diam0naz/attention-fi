import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScoredDay } from "./scoreboard";
import { savable, savedBy, settle } from "./scoreboard-log";

function reading(date: string, over: Partial<ScoredDay> = {}): ScoredDay {
  return {
    symbol: "BTC",
    date,
    attention: 1.2,
    move: -0.3,
    gap: 1.5,
    verdict: "loud-not-priced",
    views: 1500,
    usualViews: 1000,
    change: 0.004,
    usualMove: 0.01,
    outcome: null,
    ...over,
  };
}

test("a reading can be saved only on the day after it, before the judged move starts", () => {
  const days = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"].map((d) => reading(d));
  const at = (iso: string) => savable(days, new Date(iso)).map((d) => d.date);
  assert.deepEqual(at("2026-12-31T00:05:00Z"), ["2026-12-30"]);
  assert.deepEqual(at("2026-12-31T23:59:59Z"), ["2026-12-30"]);
  // Midnight starts the first move that could prove it right or wrong.
  assert.deepEqual(at("2027-01-01T00:00:00Z"), ["2026-12-31"]);
  assert.equal(savedBy("2026-12-31").toISOString(), "2027-01-02T00:00:00.000Z");
});

test("a saved reading is judged by the usual move it was saved with", () => {
  const saved = reading("2026-12-28", { usualMove: 0.02 });
  // Worked out again later, the usual move came out lower and the call would pass.
  const later = reading("2026-12-28", {
    usualMove: 0.01,
    outcome: { date: "2026-12-30", change: -0.015, moved: true },
  });
  assert.deepEqual(settle(saved, [later]), { date: "2026-12-30", change: -0.015, moved: false });
});

test("nothing is settled before the judged day has finished, or from another asset", () => {
  const saved = reading("2026-12-28");
  assert.equal(settle(saved, [reading("2026-12-28")]), null);
  assert.equal(settle(saved, [reading("2026-12-28", { symbol: "ETH", outcome: { date: "2026-12-30", change: 0.2, moved: true } })]), null);
});
