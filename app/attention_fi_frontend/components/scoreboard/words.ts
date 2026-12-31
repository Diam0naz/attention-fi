import type { Verdict } from "@/lib/scoreboard";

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
