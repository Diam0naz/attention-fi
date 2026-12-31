import type { MindshareSource } from "@/lib/mindshare-engine";

/** One reading every three hours, for thirty days. */
export const HISTORY_STEP_SEC = 3 * 3600;
export const POINTS_PER_DAY = 86_400 / HISTORY_STEP_SEC;
export const HISTORY_POINTS = 30 * POINTS_PER_DAY + 1;

export interface MindshareSeries {
  handle: string;
  vertical: string;
  /** "engine" is simulated; anything else was measured from live posts. */
  source: MindshareSource;
  /** Aligned with `times`. Null where nothing had been recorded yet. */
  values: (number | null)[];
}

export interface MindshareHistory {
  /** Epoch seconds, oldest first. The newest entry is the current bucket. */
  times: number[];
  series: MindshareSeries[];
}

/** A handle as the attention field draws it: a gap-free line over the window. */
export interface FieldEntry {
  handle: string;
  vertical: string;
  values: number[];
  /** Set on the band that stands for everyone too small to have their own. */
  others?: number;
}

export interface FieldData {
  entries: FieldEntry[];
  times: number[];
  measured: boolean;
  /** Whether the readings add up to the whole conversation (measured sets do). */
  whole: boolean;
}

/** Fewer than this and a "field" is just a couple of bars. */
const MIN_MEASURED = 4;

/**
 * Turns the raw history into one consistent set of bands.
 *
 * Measured and simulated handles are never drawn together: a measured share is
 * a fraction of real posts among the tracked accounts, a simulated one is not a
 * fraction of anything, and stacking them would invent a total. With enough
 * measured handles they get the field; otherwise the simulated catalogue does,
 * and the caller labels it.
 */
export function buildField(history: MindshareHistory, max = 12): FieldData {
  const real = history.series.filter((s) => s.source !== "engine");
  const measured = real.length >= MIN_MEASURED;
  const set = measured ? real : history.series.filter((s) => s.source === "engine");

  // Start where most of the set has readings, so the early part isn't two or
  // three accounts splitting the whole field between them.
  let start = 0;
  if (measured) {
    start = history.times.findIndex(
      (_, i) => set.filter((s) => s.values[i] !== null).length >= set.length * 0.6,
    );
    if (start < 0) start = history.times.length - 1;
  }

  const lines: FieldEntry[] = set.map((s) => ({
    handle: s.handle,
    vertical: s.vertical,
    values: s.values.slice(start).map((v) => v ?? 0),
  }));
  const now = (e: FieldEntry) => e.values[e.values.length - 1] ?? 0;
  lines.sort((a, b) => now(b) - now(a));

  let entries = lines;
  if (lines.length > max) {
    const rest = lines.slice(max - 1);
    entries = lines.slice(0, max - 1);
    entries.push({
      handle: `${rest.length} others`,
      vertical: "",
      others: rest.length,
      values: rest[0]!.values.map((_, i) => rest.reduce((sum, e) => sum + e.values[i]!, 0)),
    });
  }
  return { entries, times: history.times.slice(start), measured, whole: measured };
}

/** Linear read between two points; `i` may be fractional. */
export function valueAt(values: readonly number[], i: number): number {
  if (values.length === 0) return 0;
  const x = Math.max(0, Math.min(values.length - 1, i));
  const f = Math.floor(x);
  const g = Math.min(values.length - 1, f + 1);
  return values[f]! + (values[g]! - values[f]!) * (x - f);
}

/** Points gained or lost over the `days` before position `i`. */
export function pointsOver(values: readonly number[], i: number, days: number): number {
  return valueAt(values, i) - valueAt(values, i - days * POINTS_PER_DAY);
}

/** One handle's recorded readings, without the leading gap. */
export function recorded(series: MindshareSeries | undefined): number[] {
  return series ? series.values.filter((v): v is number => v !== null) : [];
}

export interface Movement {
  /** How many days the change covers: seven, or fewer while history is short. */
  days: number;
  points: number;
  others: { handle: string; points: number }[];
}

/**
 * How one handle moved over the last week, and who moved the other way.
 *
 * Compared only with handles measured the same way it is. Null until at least
 * a day has been recorded.
 */
export function movement(history: MindshareHistory, handle: string, max = 5): Movement | null {
  const me = history.series.find((s) => s.handle === handle.toLowerCase());
  const mine = recorded(me);
  const days = Math.min(7, Math.floor((mine.length - 1) / POINTS_PER_DAY));
  if (!me || days < 1) return null;
  const points = pointsOver(mine, mine.length - 1, days);
  const real = me.source !== "engine";
  const others = history.series
    .filter((s) => s !== me && (s.source !== "engine") === real)
    .map((s) => ({ handle: s.handle, line: recorded(s) }))
    .filter((s) => s.line.length > days * POINTS_PER_DAY)
    .map((s) => ({ handle: s.handle, points: pointsOver(s.line, s.line.length - 1, days) }))
    .filter((s) => s.points * points < 0 && Math.abs(s.points) >= 0.005)
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
    .slice(0, max);
  return { days, points, others };
}

/**
 * A handle's share as a function of time, for drawing under a price chart.
 *
 * Read at each candle's own time rather than plotted at the readings' times, so
 * both sit on one axis without gaps opening between candles. Null for a time
 * before anything was recorded.
 */
export function shareOverTime(
  history: MindshareHistory | undefined,
  handle: string,
): ((epochSec: number) => number | null) | null {
  const line = history?.series.find((s) => s.handle === handle.replace(/^@/, "").toLowerCase());
  if (!history || !line) return null;
  const start = line.values.findIndex((v) => v !== null);
  if (start < 0 || line.values.length - start < 2) return null;
  const values = line.values.slice(start) as number[];
  const from = history.times[start]!;
  const step = history.times[start + 1]! - from;
  return (time) => (time < from ? null : valueAt(values, (time - from) / step));
}
