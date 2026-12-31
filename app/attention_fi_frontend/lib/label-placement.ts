/**
 * Puts a short label beside each dot on a chart without covering anything.
 *
 * Every label tries the same places in the same order: right of its dot first,
 * then left, above and below, then further out. It takes the first that is
 * clear of every dot, every label already placed and the edges. If none is
 * clear it takes the one that covers least. The most crowded dots choose first,
 * because they have the fewest places to go.
 */

export interface Dot {
  id: string;
  x: number;
  y: number;
}

export interface PlacedLabel {
  id: string;
  /** Left edge and middle of the text. */
  x: number;
  y: number;
  width: number;
  /** Far enough from its dot to need a line back to it. */
  far: boolean;
}

export interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Capitals in the app's typeface, as a share of the type size. */
const CHAR_WIDTH = 0.74;
const DOT_RADIUS = 7;
const GAP = 4;

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

const dotBox = (d: Dot): Box => ({ x0: d.x - DOT_RADIUS, x1: d.x + DOT_RADIUS, y0: d.y - DOT_RADIUS, y1: d.y + DOT_RADIUS });

export function labelBox(label: { id: string; x: number; y: number }, size: number): Box {
  return {
    x0: label.x,
    x1: label.x + label.id.length * size * CHAR_WIDTH,
    y0: label.y - size * 0.5,
    y1: label.y + size * 0.5,
  };
}

export function placeLabels(dots: readonly Dot[], size: number, frame: Frame, blocked: readonly Box[] = []): PlacedLabel[] {
  const near = (d: Dot) => dots.filter((o) => o !== d && Math.hypot(o.x - d.x, o.y - d.y) < size * 4).length;
  const taken: Box[] = [...dots.map(dotBox), ...blocked];
  const placed: PlacedLabel[] = [];

  for (const d of [...dots].sort((a, b) => near(b) - near(a) || a.y - b.y || a.x - b.x)) {
    const w = d.id.length * size * CHAR_WIDTH;
    const side = DOT_RADIUS + GAP;
    const spots: { x: number; y: number; far: boolean }[] = [
      { x: d.x + side, y: d.y, far: false },
      { x: d.x - side - w, y: d.y, far: false },
      { x: d.x - w / 2, y: d.y - side - size * 0.5, far: false },
      { x: d.x - w / 2, y: d.y + side + size * 0.5, far: false },
    ];
    for (const step of [1, 1.7, 2.4, 3.1, 3.8]) {
      for (const dy of [-step * size, step * size]) {
        spots.push({ x: d.x + side, y: d.y + dy, far: true }, { x: d.x - side - w, y: d.y + dy, far: true });
      }
    }
    let best = spots[0]!;
    let bestCost = Infinity;
    for (const s of spots) {
      const box = labelBox({ id: d.id, ...s }, size);
      const outside =
        Math.max(0, frame.left - box.x0) + Math.max(0, box.x1 - frame.right) + Math.max(0, frame.top - box.y0) + Math.max(0, box.y1 - frame.bottom);
      const cost = taken.reduce((sum, t) => sum + overlap(box, t), 0) + outside * size;
      if (cost < bestCost) {
        best = s;
        bestCost = cost;
      }
      if (cost === 0) break;
    }
    placed.push({ id: d.id, ...best, width: w });
    taken.push(labelBox({ id: d.id, ...best }, size));
  }
  return placed;
}
