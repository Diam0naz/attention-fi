import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { briefsByHash, campaignDbConfigured, saveBrief } from "@/lib/campaign-db";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Longest brief accepted. Long enough for real terms, short enough to read. */
const MAX_BRIEF = 4_000;
const MAX_LOOKUP = 50;
const HEX64 = /^[0-9a-f]{64}$/;

/** Read: ?hashes=<hex>,<hex>… → { briefs: { [hash]: text } }. */
export async function GET(req: NextRequest) {
  if (!campaignDbConfigured()) return NextResponse.json({ briefs: {} });
  const hashes = (req.nextUrl.searchParams.get("hashes") ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => HEX64.test(h))
    .slice(0, MAX_LOOKUP);
  try {
    return NextResponse.json({ briefs: await briefsByHash(hashes) });
  } catch (e) {
    console.error("[/api/campaigns/brief] read failed:", e);
    return NextResponse.json({ error: "read failed" }, { status: 500 });
  }
}

/**
 * Store a brief: { text }. The server hashes it itself and returns the hash,
 * so nobody can file text under a hash it doesn't match.
 */
export async function POST(req: NextRequest) {
  const limited = await rateLimit("campaigns:brief", clientKey(req));
  if (!limited.ok) return tooManyRequests(limited);
  if (!campaignDbConfigured()) return NextResponse.json({ ok: false, reason: "db-not-configured" });

  let text: unknown;
  try {
    text = ((await req.json()) as { text?: unknown }).text;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (typeof text !== "string" || !text.trim() || text.length > MAX_BRIEF) {
    return NextResponse.json({ error: `brief must be 1–${MAX_BRIEF} characters` }, { status: 400 });
  }
  const hash = createHash("sha256").update(text, "utf8").digest("hex");
  try {
    await saveBrief(hash, text);
    return NextResponse.json({ ok: true, hash });
  } catch (e) {
    console.error("[/api/campaigns/brief] write failed:", e);
    return NextResponse.json({ error: "write failed" }, { status: 500 });
  }
}
