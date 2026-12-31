import { cache, Suspense } from "react";
import { after, connection } from "next/server";
import { Footer } from "@/components/feed/footer";
import { Hero, HeroAnswer } from "@/components/scoreboard/hero";
import { ScoreboardView } from "@/components/scoreboard/scoreboard-view";
import { readBoard } from "@/lib/scoreboard-data";
import { logReadings } from "@/lib/scoreboard-db";

/** Read once a visit, for both the answer at the top and the board under it. */
const boardForVisit = cache(async () => {
  // Read per request, not at build: a build with no network would otherwise
  // publish an empty board. The sources themselves are cached for three hours.
  await connection();
  return readBoard();
});

async function Answer() {
  const board = await boardForVisit();
  return board.span ? <HeroAnswer record={board.record} /> : "The sources aren’t answering right now, so there’s no record to show.";
}

async function Board() {
  const board = await boardForVisit();
  // The schedule in vercel.json does the saving. A visit is a second chance on
  // a day the schedule missed. Nothing the visitor sends is stored.
  if (board.saved) {
    after(() =>
      logReadings(board.days).catch((e) => console.warn(`[scoreboard] log: ${e instanceof Error ? e.message : "failed"}`)),
    );
  }
  return <ScoreboardView board={board} />;
}

export default function Home() {
  return (
    <>
      <main>
        <Hero>
          <Suspense fallback="Reading the record…">
            <Answer />
          </Suspense>
        </Hero>
        <Suspense fallback={<p className="min-h-[70vh] px-4 pt-6 text-dim sm:px-[3vw]">Reading views and prices…</p>}>
          <Board />
        </Suspense>
      </main>
      <Footer wide />
    </>
  );
}
