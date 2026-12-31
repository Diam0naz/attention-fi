import type { Metadata } from "next";
import { Suspense } from "react";
import { after, connection } from "next/server";
import { ScoreboardView } from "@/components/scoreboard/scoreboard-view";
import { readBoard } from "@/lib/scoreboard-data";
import { logReadings } from "@/lib/scoreboard-db";

export const metadata: Metadata = {
  title: "Scoreboard | AttentionFi",
  description: "Where attention has moved and the price hasn't, with a record of what happened next.",
};

async function Board() {
  // Read per request, not at build: a build with no network would otherwise
  // publish an empty board. The sources themselves are cached for three hours.
  await connection();
  const board = await readBoard();
  // The schedule in vercel.json does the saving. A visit is a second chance on
  // a day the schedule missed. Nothing the visitor sends is stored.
  if (board.saved) {
    after(() =>
      logReadings(board.days).catch((e) => console.warn(`[scoreboard] log: ${e instanceof Error ? e.message : "failed"}`)),
    );
  }
  return <ScoreboardView board={board} />;
}

export default function ScoreboardPage() {
  return (
    <Suspense
      fallback={
        <main className="px-4 pt-4 pb-10 lg:px-6.5 lg:pt-6.5">
          <h1 className="text-[clamp(32px,3.6vw,46px)] font-semibold">Reading views and prices…</h1>
        </main>
      }
    >
      <Board />
    </Suspense>
  );
}
