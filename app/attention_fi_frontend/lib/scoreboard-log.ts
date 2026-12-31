/**
 * The saved record: readings written down before the move they're judged on.
 *
 * The page can always work the past out again from its sources, but a record
 * made that way can't show it wasn't tuned to look good. So each day's reading
 * is saved once, as it stood, and never changed.
 *
 * Pure rules only. lib/scoreboard-db.ts does the storing.
 */
import { addDays, type Outcome, type ScoredDay } from "@/lib/scoreboard";

/**
 * Which way of scoring made a reading. Raise it whenever the arithmetic in
 * lib/scoreboard.ts or a source changes, so old and new readings are never
 * counted as one record.
 */
export const RULE = "wikipedia-1";

/**
 * The last moment a reading for `date` can still be saved.
 *
 * A call made from day D is judged on the move from the close of the next
 * trading day to the close of the one after. That move can't start before
 * D+1 ends, so a reading saved by then was saved without knowing any of it.
 */
export function savedBy(date: string): Date {
  return new Date(`${addDays(date, 2)}T00:00:00Z`);
}

/** The readings that may be saved now. A day that was missed stays missed. */
export function savable(days: readonly ScoredDay[], now: Date): ScoredDay[] {
  const today = now.toISOString().slice(0, 10);
  return days.filter((d) => d.date < today && now < savedBy(d.date));
}

/**
 * The outcome of a saved reading, judged against the usual move it was saved
 * with rather than one worked out later. Null while the judged day is running.
 */
export function settle(saved: ScoredDay, fresh: readonly ScoredDay[]): Outcome | null {
  const outcome = fresh.find((d) => d.symbol === saved.symbol && d.date === saved.date)?.outcome;
  if (!outcome) return null;
  return { ...outcome, moved: Math.abs(outcome.change) > saved.usualMove };
}
