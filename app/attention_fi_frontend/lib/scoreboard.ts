/**
 * Loud versus priced: has attention moved while the price hasn't?
 *
 * Pure arithmetic over daily series, so every number on /scoreboard can be
 * recomputed by hand. Nothing here fetches, and nothing here is simulated.
 *
 * For one asset on one day:
 *
 *   attention = how far the day's Wikipedia views sit above or below usual,
 *               in units of how far they normally stray from it. "Usual" is the
 *               same weekday over the four weeks before, because page views
 *               have a weekly rhythm. Zero is always "as many views as usual",
 *               so a day can't count as loud with fewer views than normal.
 *   move      = how large the day's price move was, up or down, against the
 *               middle move of the 28 trading days before, in standard
 *               deviations. Zero is a usual day, and it is the same line a call
 *               is later judged against.
 *   gap       = attention minus move.
 *
 * Every baseline uses only days before the one being scored. A score that let
 * its own day, or a later one, into the baseline would look better in the
 * record than it could ever do live.
 */

const DAY_MS = 86_400_000;
export const BASELINE_DAYS = 28;
/** Scores are cut off here, so one freak day can't flatten the whole chart. */
export const SCORE_CAP = 4;
/** Attention this far above usual counts as loud. */
export const LOUD_AT = 1;
/** A price move this far above usual counts as big. */
export const BIG_MOVE_AT = 1;
/** A sparse trading day is treated as closed: under this share of the usual number of trades. */
const THIN_TRADES = 0.1;
/**
 * Floors, so an unusually flat month can't turn noise into a spike. The first
 * means a loud day always has at least about a tenth more views than usual.
 */
const MIN_VIEWS_SPREAD = 0.1;
const MIN_MOVE_SD = 0.002;
/** Below this many calls, a hit rate says nothing. */
export const MIN_CALLS = 30;

export interface PriceDay {
  /** UTC date, YYYY-MM-DD. */
  date: string;
  close: number;
  trades: number;
}

export interface AssetSeries {
  symbol: string;
  /** Completed UTC days, oldest first. */
  prices: PriceDay[];
  /** UTC date → Wikipedia page views by people. */
  views: ReadonlyMap<string, number>;
  /** Stocks: score weekdays only, and skip days with next to no trading. */
  weekdaysOnly: boolean;
}

export type Verdict = "loud-not-priced" | "loud-and-priced" | "moved-quietly" | "quiet";

export interface Reading {
  symbol: string;
  date: string;
  attention: number;
  move: number;
  gap: number;
  verdict: Verdict;
  views: number;
  /** Views on a usual same weekday. */
  usualViews: number;
  /** The day's price change, as a fraction. */
  change: number;
  /** The middle daily move, up or down, over the baseline. This is the line a call is judged against. */
  usualMove: number;
}

export interface Outcome {
  /** The day whose move is judged. */
  date: string;
  change: number;
  /** True when that move, up or down, was bigger than usual. */
  moved: boolean;
}

export interface ScoredDay extends Reading {
  /** Null while the judged day hasn't finished. */
  outcome: Outcome | null;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function mean(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function sd(xs: readonly number[]): number {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const capped = (z: number) => Math.max(-SCORE_CAP, Math.min(SCORE_CAP, z));

function moveScore(size: number, usual: number, before: readonly number[]): number {
  return capped((size - usual) / Math.max(sd(before), MIN_MOVE_SD));
}

/**
 * The excess is already measured from usual, so it is only scaled, by the
 * typical size of an excess. Subtracting the recent average as well would call
 * a fading asset loud for fading a little less than it had been.
 */
function attentionScore(excess: number, before: readonly number[]): number {
  const typical = Math.sqrt(mean(before.map((x) => x * x)));
  return capped(excess / Math.max(typical, MIN_VIEWS_SPREAD));
}

/** The days an asset is scored on. A closed market isn't a price that "didn't move". */
export function tradingDays(series: AssetSeries): PriceDay[] {
  if (!series.weekdaysOnly) return series.prices.filter((p) => p.trades > 0);
  const weekdays = series.prices.filter((p) => {
    const d = new Date(`${p.date}T00:00:00Z`).getUTCDay();
    return d !== 0 && d !== 6 && p.trades > 0;
  });
  return weekdays.filter((p, i) => {
    const before = weekdays.slice(Math.max(0, i - BASELINE_DAYS), i);
    return before.length < 5 || p.trades >= THIN_TRADES * median(before.map((b) => b.trades));
  });
}

/** Log views against the same weekday over the four weeks before. Null when any are missing. */
function viewsAgainstUsual(
  views: ReadonlyMap<string, number>,
  date: string,
): { excess: number; usual: number } | null {
  const today = views.get(date);
  if (today === undefined) return null;
  const past: number[] = [];
  for (let w = 1; w <= 4; w++) {
    const v = views.get(addDays(date, -7 * w));
    if (v === undefined) return null;
    past.push(Math.log(v + 1));
  }
  const usual = mean(past);
  return { excess: Math.log(today + 1) - usual, usual: Math.exp(usual) - 1 };
}

export function verdictOf(attention: number, move: number): Verdict {
  if (attention >= LOUD_AT) return move <= 0 ? "loud-not-priced" : "loud-and-priced";
  return move >= BIG_MOVE_AT ? "moved-quietly" : "quiet";
}

/**
 * Score every day that has enough history, oldest first.
 *
 * Wikipedia publishes a day's views during the day after, so a call made from
 * day D can't be acted on before D+1. The outcome is therefore the move over
 * the trading day after that one: from the close of D+1 to the close of D+2.
 * Judging D+1 itself would credit the score with moves nobody could have
 * traded on.
 */
export function scoreDays(series: AssetSeries): ScoredDay[] {
  const days = tradingDays(series);
  const changes = days.map((p, i) => (i === 0 ? 0 : p.close / days[i - 1]!.close - 1));
  const excess = days.map((p) => viewsAgainstUsual(series.views, p.date));
  const out: ScoredDay[] = [];

  for (let i = BASELINE_DAYS + 1; i < days.length; i++) {
    const now = excess[i];
    if (!now) continue;
    const usualExcess = excess.slice(i - BASELINE_DAYS, i).flatMap((e) => (e ? [e.excess] : []));
    if (usualExcess.length < BASELINE_DAYS * 0.8) continue;
    const usualMoves = changes.slice(i - BASELINE_DAYS, i).map(Math.abs);
    const usualMove = median(usualMoves);

    const attention = attentionScore(now.excess, usualExcess);
    const move = moveScore(Math.abs(changes[i]!), usualMove, usualMoves);
    const judged = days[i + 2];
    out.push({
      symbol: series.symbol,
      date: days[i]!.date,
      attention,
      move,
      gap: attention - move,
      verdict: verdictOf(attention, move),
      views: series.views.get(days[i]!.date)!,
      usualViews: now.usual,
      change: changes[i]!,
      usualMove,
      outcome: judged
        ? { date: judged.date, change: changes[i + 2]!, moved: Math.abs(changes[i + 2]!) > usualMove }
        : null,
    });
  }
  return out;
}

export interface Rate {
  calls: number;
  hits: number;
}

export interface TrackRecord {
  /** Loud, not priced: the call this page makes. */
  loud: Rate;
  /**
   * The fair comparison: days when the price was just as still but attention
   * was normal. If the call doesn't beat these, attention added nothing.
   */
  quietPrice: Rate;
  /** The simplest price-only guess: a big move today means another one. */
  afterBigMove: Rate;
  /** Of the loud, not priced calls, how many went up on the judged day. */
  rose: number;
  /**
   * "better" and "worse" need enough calls and a difference that chance alone
   * would rarely produce. Everything short of that is "unclear".
   */
  against: { quietPrice: Comparison; afterBigMove: Comparison };
}

export type Comparison = "better" | "worse" | "unclear" | "too-few";

/** Two-proportion test at the usual 95% level. */
export function compare(a: Rate, b: Rate): Comparison {
  if (a.calls < MIN_CALLS || b.calls < MIN_CALLS) return "too-few";
  const pa = a.hits / a.calls;
  const pb = b.hits / b.calls;
  const p = (a.hits + b.hits) / (a.calls + b.calls);
  const se = Math.sqrt(p * (1 - p) * (1 / a.calls + 1 / b.calls));
  if (se === 0) return "unclear";
  const z = (pa - pb) / se;
  return z >= 1.96 ? "better" : z <= -1.96 ? "worse" : "unclear";
}

export function recordOf(days: readonly ScoredDay[]): TrackRecord {
  const settled = days.filter((d) => d.outcome !== null);
  const rate = (xs: readonly ScoredDay[]): Rate => ({
    calls: xs.length,
    hits: xs.filter((d) => d.outcome!.moved).length,
  });
  const calls = settled.filter((d) => d.verdict === "loud-not-priced");
  const loud = rate(calls);
  const quietPrice = rate(settled.filter((d) => d.move <= 0 && d.verdict !== "loud-not-priced"));
  const afterBigMove = rate(settled.filter((d) => d.move >= BIG_MOVE_AT));
  return {
    loud,
    quietPrice,
    afterBigMove,
    rose: calls.filter((d) => d.outcome!.change > 0).length,
    against: { quietPrice: compare(loud, quietPrice), afterBigMove: compare(loud, afterBigMove) },
  };
}
