import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const TTL_MS = 60_000;

let cached: { usd: number; at: number } | null = null;

/** SOL/USD spot for USD display labels. Cached ~60s; the program itself is
 *  lamports/SOL-native, so this is a display rate, not an on-chain oracle. */
export async function GET() {
  if (cached && Date.now() - cached.at < TTL_MS) {
    return NextResponse.json({ usd: cached.usd, cached: true });
  }
  try {
    const res = await fetch("https://api.coinbase.com/v2/prices/SOL-USD/spot", {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`coinbase ${res.status}`);
    const json = (await res.json()) as { data?: { amount?: string } };
    const usd = Number(json.data?.amount);
    if (!Number.isFinite(usd) || usd <= 0) throw new Error("bad price");
    cached = { usd, at: Date.now() };
    return NextResponse.json({ usd });
  } catch {
    // The last good value if there is one. Never a made-up rate: the client
    // shows that it has no price instead.
    return NextResponse.json({ usd: cached?.usd ?? null, stale: true });
  }
}
