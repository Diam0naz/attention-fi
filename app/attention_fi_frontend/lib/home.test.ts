import assert from "node:assert/strict";
import { test } from "node:test";
import { answer } from "@/components/scoreboard/words";
import type { TrackRecord } from "@/lib/scoreboard";
import { isOutOfScopePath } from "@/lib/scope";
import { isGatedPath } from "@/lib/v0-gate";

const rate = (hits: number, calls: number) => ({ hits, calls });
const record = (over: Partial<TrackRecord>): TrackRecord => ({
  loud: rate(43, 86),
  quietPrice: rate(354, 730),
  afterBigMove: rate(161, 297),
  rose: 41,
  against: { quietPrice: "unclear", afterBigMove: "unclear" },
  ...over,
});

test("the answer claims nothing the record can't support", () => {
  const a = answer(record({}));
  assert.equal(a.short, "So far, not that we can measure.");
  assert.match(a.detail, /50% of our calls, against 48% of days/);
});

test("too few calls gives no percentage", () => {
  const a = answer(record({ loud: rate(3, 4), against: { quietPrice: "too-few", afterBigMove: "too-few" } }));
  assert.equal(a.short, "Too early to say.");
  assert.equal(a.detail, "There are 4 settled calls so far.");
});

test("beating calm days alone isn't a yes", () => {
  const a = answer(record({ against: { quietPrice: "better", afterBigMove: "unclear" } }));
  assert.match(a.short, /watching the price alone/);
});

test("launch screens are gone, but a holder can still sell and claim", () => {
  for (const p of ["/discover", "/discover/defi", "/launch", "/terminal", "/campaigns"]) assert.ok(isOutOfScopePath(p), p);
  for (const p of ["/", "/token/someone", "/profile"]) assert.ok(!isOutOfScopePath(p), p);
  assert.ok(isGatedPath("/profile"));
  assert.ok(!isGatedPath("/"));
});
