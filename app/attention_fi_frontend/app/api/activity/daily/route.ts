import { NextResponse, type NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { crawlIfStale } from "@/lib/indexer";
import { getDailyTotals, indexerDbConfigured } from "@/lib/indexer-db";

export const dynamic = "force-dynamic";

const DAY = 86_400;
const MAX_MINTS = 20;
const MAX_DAYS = 30;

function isMint(s: string): boolean {
  try {
    return new PublicKey(s).toBase58() === s;
  } catch {
    return false;
  }
}

/**
 * Trading per day for up to twenty tokens: `?mints=a,b&days=7`. `days` lists
 * every day asked for, so one with no trades is a real zero and not a gap.
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const mints = [...new Set((p.get("mints") ?? "").split(",").map((m) => m.trim()).filter(Boolean))];
  if (mints.length === 0 || mints.length > MAX_MINTS || !mints.every(isMint)) {
    return NextResponse.json({ error: `mints must be 1 to ${MAX_MINTS} token addresses` }, { status: 400 });
  }
  const count = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(p.get("days")) || 7)));
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const days = Array.from({ length: count }, (_, i) => today - (count - 1 - i) * DAY);

  if (!indexerDbConfigured()) return NextResponse.json({ days, rows: [], reason: "no-db" });

  await crawlIfStale();
  return NextResponse.json({ days, rows: await getDailyTotals(mints, days[0]!) });
}
