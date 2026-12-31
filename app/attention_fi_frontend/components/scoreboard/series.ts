import { addDays, type ScoredDay, type Verdict } from "@/lib/scoreboard";

export interface GapBar {
  date: string;
  /** Days since the first one shown, so a closed market leaves a space. */
  day: number;
  /** Both scores, where 0 is a usual day, and the distance between them. */
  attention: number;
  move: number;
  gap: number;
  verdict: Verdict;
  call: boolean;
  /** Views as a multiple of usual. */
  views: number;
  /** The day's price change, as a fraction. */
  change: number;
}

/** One asset's gaps over the last `count` calendar days, ending on `to`. */
export function lastGaps(days: readonly ScoredDay[], symbol: string, to: string, count: number): GapBar[] {
  const from = addDays(to, 1 - count);
  return days
    .filter((d) => d.symbol === symbol && d.date >= from && d.date <= to)
    .map((d) => ({
      date: d.date,
      day: Math.round((Date.parse(d.date) - Date.parse(from)) / 86_400_000),
      attention: d.attention,
      move: d.move,
      gap: d.gap,
      verdict: d.verdict,
      call: d.verdict === "loud-not-priced",
      views: d.views / d.usualViews,
      change: d.change,
    }));
}

export type CallState = "moved" | "still" | "open";

export function callState(c: ScoredDay): CallState {
  return c.outcome === null ? "open" : c.outcome.moved ? "moved" : "still";
}

const ORDER: Record<CallState, number> = { moved: 0, still: 1, open: 2 };

/**
 * Calls by the month they were made in, oldest month first, with no month
 * skipped. Inside a month the ones that moved come first, so how full each
 * stack is with them can be seen without counting.
 */
export function callsByMonth(calls: readonly ScoredDay[]): { month: string; calls: ScoredDay[] }[] {
  if (calls.length === 0) return [];
  const months = calls.map((c) => c.date.slice(0, 7)).sort();
  const last = months.at(-1)!;
  const out: { month: string; calls: ScoredDay[] }[] = [];
  for (let m = months[0]!; m <= last; m = nextMonth(m)) {
    out.push({
      month: m,
      calls: calls
        .filter((c) => c.date.startsWith(m))
        .sort((a, b) => ORDER[callState(a)] - ORDER[callState(b)] || a.date.localeCompare(b.date)),
    });
  }
  return out;
}

function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
