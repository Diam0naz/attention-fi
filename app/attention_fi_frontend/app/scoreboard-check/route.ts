// Test copy only: reads the scoreboard's sources once during the build and
// prints what came back, so real readings can be checked in the build log.
import { readBoard } from "@/lib/scoreboard-data";

export const dynamic = "force-static";

export async function GET() {
  const b = await readBoard();
  for (const r of b.rows) {
    const l = r.latest;
    console.log(
      `SB row ${r.symbol} ${l ? `${l.date} views=${l.views} usual=${Math.round(l.usualViews)} att=${l.attention.toFixed(2)} chg=${(l.change * 100).toFixed(2)} usualMove=${(l.usualMove * 100).toFixed(2)} move=${l.move.toFixed(2)} gap=${l.gap.toFixed(2)} ${l.verdict}` : `missing ${r.missing}`}`,
    );
  }
  console.log(`SB record ${JSON.stringify(b.record)} span ${JSON.stringify(b.span)} calls=${b.calls.length}`);
  for (const c of b.calls.slice(0, 14)) {
    console.log(`SB call ${c.symbol} ${c.date} x${(c.views / c.usualViews).toFixed(2)} -> ${c.outcome ? `${c.outcome.date} ${(c.outcome.change * 100).toFixed(2)} usual ${(c.usualMove * 100).toFixed(2)} ${c.outcome.moved}` : "open"}`);
  }
  return new Response("ok");
}
