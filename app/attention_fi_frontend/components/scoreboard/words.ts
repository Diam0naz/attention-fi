import { MIN_CALLS, type Rate, type TrackRecord, type Verdict } from "@/lib/scoreboard";

const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** "Wed 30 Dec", from a UTC date. */
export function longDate(date: string): string {
  return day.format(new Date(`${date}T00:00:00Z`)).replace(",", "");
}

/** A multiple of usual: "3.1x". */
export function times(ratio: number): string {
  return `${ratio.toFixed(1)}×`;
}

export const VERDICT_WORDS: Record<Verdict, string> = {
  "loud-not-priced": "Loud, not priced",
  "loud-and-priced": "Loud and priced",
  "moved-quietly": "Moved without attention",
  quiet: "Quiet",
};

const share = (r: Rate) => `${((r.hits / r.calls) * 100).toFixed(0)}%`;

/**
 * The answer to the home page's question, saying only what the record
 * supports. A price that moves more than usual isn't a price that rises, so
 * the detail never says which way.
 */
export function answer({ loud, quietPrice, against }: TrackRecord): { short: string; detail: string } {
  if (against.quietPrice === "too-few") {
    return {
      short: "Too early to say.",
      detail: loud.calls < MIN_CALLS ? `There are ${loud.calls} settled calls so far.` : "There’s too little to compare the calls with yet.",
    };
  }
  const detail = `The price then moved more than usual after ${share(loud)} of our calls, against ${share(quietPrice)} of days just as calm without the attention.`;
  switch (against.quietPrice) {
    case "better":
      return {
        short: against.afterBigMove === "better" ? "So far, it looks that way." : "So far, a little, but watching the price alone would tell you as much.",
        detail,
      };
    case "worse":
      return { short: "So far, no.", detail };
    case "unclear":
      return { short: "So far, not that we can measure.", detail };
  }
}
