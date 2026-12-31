import { NextResponse } from "next/server";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { readAssets } from "@/lib/scoreboard-data";
import { logReadings, scoreboardDbConfigured } from "@/lib/scoreboard-db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Saves the day's scoreboard readings and settles the ones whose judged day has
 * finished. Called on the schedule in vercel.json, several times a day because
 * Wikipedia's counts for a day arrive at no fixed hour.
 *
 * Open to anyone, like the other recorders here: the caller only triggers it.
 * Every number is read from the sources by the server, a reading that is
 * already saved is never touched, and one that is too late is never added.
 */
export async function GET(request: Request) {
  if (!scoreboardDbConfigured()) return NextResponse.json({ saved: 0, settled: 0, reason: "no-db" });
  const limited = await rateLimit("scoreboard:log", clientKey(request));
  if (!limited.ok) return tooManyRequests(limited);

  try {
    const now = new Date();
    const read = await readAssets(now, "fresh");
    const run = await logReadings(read.flatMap((r) => r.days), now);
    const unread = read.filter((r) => r.row.missing === "views" || r.row.missing === "price").map((r) => r.row.symbol);
    console.log(`[scoreboard] log: saved ${run.saved}, settled ${run.settled}${unread.length ? `, unread ${unread.join(" ")}` : ""}`);
    return NextResponse.json({ ...run, unread });
  } catch (e) {
    console.error("[scoreboard] log failed", e);
    return NextResponse.json({ saved: 0, settled: 0, error: "log failed" }, { status: 500 });
  }
}
