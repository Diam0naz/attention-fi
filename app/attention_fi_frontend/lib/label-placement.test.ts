import assert from "node:assert/strict";
import { test } from "node:test";
import { labelBox, placeLabels, type Dot } from "./label-placement";

const FRAME = { left: 0, right: 360, top: 12, bottom: 370 };
const SIZE = 14;
const R = 7;

/** Every label clear of every other label, every dot and the edges. */
function assertClear(dots: Dot[]) {
  const labels = placeLabels(dots, SIZE, FRAME);
  assert.equal(labels.length, dots.length);
  const boxes = labels.map((l) => ({ id: l.id, ...labelBox(l, SIZE) }));
  for (const a of boxes) {
    assert.ok(a.x0 >= FRAME.left && a.x1 <= FRAME.right && a.y0 >= FRAME.top && a.y1 <= FRAME.bottom, `${a.id} leaves the chart`);
    for (const b of boxes) {
      if (a.id >= b.id) continue;
      assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `${a.id} covers ${b.id}`);
    }
    for (const d of dots) {
      assert.ok(a.x1 <= d.x - R || a.x0 >= d.x + R || a.y1 <= d.y - R || a.y0 >= d.y + R, `${a.id} covers the dot of ${d.id}`);
    }
  }
}

test("a lone dot keeps its label on the right", () => {
  const [l] = placeLabels([{ id: "BTC", x: 100, y: 100 }], SIZE, FRAME);
  assert.ok(l!.x > 100 && l!.y === 100 && !l!.far);
});

test("a dot by the right edge gets its label on the left", () => {
  const [l] = placeLabels([{ id: "BTC", x: 350, y: 100 }], SIZE, FRAME);
  assert.ok(l!.x + l!.width < 350);
});

test("the crowded day of 30 December stays readable on a phone", () => {
  // Read off the page as it looked at 500 px, where SOL's first letter and
  // most of TSLA were hidden.
  const at = (id: string, x: number, y: number): Dot => ({ id, x: ((x - 16) * 360) / 460, y: ((y - 269) * 360) / 460 });
  assertClear([
    at("META", 209, 417),
    at("COIN", 136, 518),
    at("DOGE", 175, 579),
    at("TSLA", 184, 598),
    at("ADA", 228, 598),
    at("ETH", 256, 622),
    at("NVDA", 197, 626),
    at("BTC", 250, 632),
    at("SOL", 183, 638),
    at("AAPL", 201, 667),
  ]);
});
