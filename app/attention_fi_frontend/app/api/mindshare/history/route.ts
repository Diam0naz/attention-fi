import { NextResponse } from "next/server";
import { LIVE_HANDLES } from "@/lib/mock-data";
import { engineMindshare } from "@/lib/mindshare-engine";
import { resolveUniverseMindshare } from "@/lib/mindshare-sources";
import { mindshareUniverse } from "@/lib/mindshare-universe";
import { getMeasuredBuckets, mindshareDbConfigured, type MindshareBucket } from "@/lib/mindshare-db";
import { HISTORY_POINTS, HISTORY_STEP_SEC, type MindshareHistory } from "@/lib/mindshare-history";

export const dynamic = "force-dynamic";

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A month of attention for every handle, on one shared time axis.
 *
 * One request for all of them rather than one per handle, because the thing
 * drawn from it is a share: a band is only meaningful next to the others at the
 * same instant.
 *
 * A measured handle's line holds only what was recorded. Readings from before
 * the first one are null, never back-filled, and a short gap in the middle
 * carries the last reading forward. Handles with no real source get the
 * engine's simulated line and say so in `source`.
 */
export async function GET() {
  const step = HISTORY_STEP_SEC;
  const now = Math.floor(Date.now() / 1000);
  const lastBucket = Math.floor(now / step) * step;
  const times = Array.from({ length: HISTORY_POINTS }, (_, i) => lastBucket - (HISTORY_POINTS - 1 - i) * step);

  const all = await mindshareUniverse();
  const { map: live, source: liveSource } = await resolveUniverseMindshare(
    all.map((u) => u.handle).filter((h) => LIVE_HANDLES.has(h)),
  );

  const recorded = new Map<string, Map<number, number>>();
  if (live && mindshareDbConfigured()) {
    let rows: MindshareBucket[] = [];
    try {
      rows = await getMeasuredBuckets(times[0]!, step);
    } catch {
      // No history this time: measured handles keep today's reading only.
    }
    for (const r of rows) {
      const line = recorded.get(r.handle) ?? new Map<number, number>();
      line.set(r.time, r.mindshare);
      recorded.set(r.handle, line);
    }
  }

  const series = all.map(({ handle, vertical }) => {
    const current = live?.get(handle);
    if (current === undefined) {
      return {
        handle,
        vertical,
        source: "engine" as const,
        values: times.map((t, i) =>
          engineMindshare(handle, i === times.length - 1 ? now * 1000 : t * 1000),
        ),
      };
    }
    const line = recorded.get(handle);
    let last: number | null = null;
    const values = times.map((t) => {
      const v = line?.get(t);
      if (v !== undefined) last = round(v);
      return last;
    });
    values[values.length - 1] = current;
    return { handle, vertical, source: liveSource, values };
  });

  const body: MindshareHistory = { times, series };
  return NextResponse.json(body, {
    headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" },
  });
}
