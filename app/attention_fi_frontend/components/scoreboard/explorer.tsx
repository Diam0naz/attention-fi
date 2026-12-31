"use client";

import { useRef, useState } from "react";
import { signed } from "@/lib/format";
import type { ScoredDay } from "@/lib/scoreboard";
import type { BoardRow } from "@/lib/scoreboard-data";
import { cn } from "@/lib/utils";
import { AssetPanel } from "./asset-panel";
import { GapField } from "./gap-field";
import { GapHistory } from "./gap-history";
import type { GapBar } from "./series";
import { CELL, HEAD, ROW } from "./table";
import { longDate, times, VERDICT_WORDS } from "./words";

type Scored = BoardRow & { latest: ScoredDay };

const MISSING = {
  views: "Wikipedia didn’t answer",
  price: "Kraken didn’t answer",
  history: "Not enough history yet",
} as const;

/**
 * Today's readings as one thing: where every asset sits, one of them up close,
 * and all their numbers. Picking an asset in the chart or the table opens it.
 */
export function Explorer({
  rows,
  histories,
  days,
}: {
  rows: BoardRow[];
  histories: Record<string, GapBar[]>;
  days: number;
}) {
  const scored = rows.filter((r): r is Scored => r.latest !== null);
  const [symbol, setSymbol] = useState(scored[0]?.symbol ?? "");
  const panel = useRef<HTMLDivElement>(null);
  const picked = scored.find((r) => r.symbol === symbol) ?? scored[0];

  const open = (s: string) => {
    setSymbol(s);
    // The panel sits above the table, so bring it back if it has scrolled away.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panel.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  };

  return (
    <>
      {picked && (
        <div className="mt-8 grid items-start gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <GapField rows={scored} picked={picked.symbol} onPick={setSymbol} />
          <div ref={panel} className="scroll-my-6">
            <AssetPanel key={picked.symbol} row={picked} bars={histories[picked.symbol] ?? []} days={days} />
          </div>
        </div>
      )}
      <Readings rows={rows} histories={histories} days={days} picked={picked?.symbol} onOpen={open} />
    </>
  );
}

function Readings({
  rows,
  histories,
  days,
  picked,
  onOpen,
}: {
  rows: BoardRow[];
  histories: Record<string, GapBar[]>;
  days: number;
  picked: string | undefined;
  onOpen: (symbol: string) => void;
}) {
  // One scale for every row, so a tall bar means the same everywhere.
  const max = Math.max(
    1,
    ...Object.values(histories)
      .flat()
      .map((b) => Math.abs(b.gap)),
  );
  // The day is said once, unless the assets are on different ones.
  const dates = new Set(rows.flatMap((r) => (r.latest ? [r.latest.date] : [])));
  const same = dates.size === 1 ? [...dates][0]! : null;
  return (
    <section className="mt-14">
      <h3 className="text-[20px] font-semibold">{same ? `All readings, ${longDate(same)}` : "All readings"}</h3>
      <table className="mt-2 w-full">
        <thead className="text-[14px] text-dim">
          <tr>
            <th className="py-2.5 text-left font-normal sm:pl-3">Asset</th>
            <th className={HEAD}>Views, of usual</th>
            <th className={HEAD}>Price</th>
            <th className={HEAD}>
              Gap<span className="max-md:hidden">, last {days} days</span>
            </th>
            <th className={cn(HEAD, "max-lg:hidden sm:pr-3")}>Reading</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const { latest } = r;
            const name = (
              <>
                <span className="block text-[17px] font-semibold">{r.name}</span>
                <span className="block text-[14px] text-dim">
                  {r.stock ? `${r.symbol} stock token` : r.symbol}
                  {latest && !same && `, ${longDate(latest.date)}`}
                </span>
              </>
            );
            if (!latest) {
              return (
                <tr key={r.symbol} className={ROW}>
                  <th scope="row" className="py-3 text-left font-normal sm:pl-3">
                    {name}
                  </th>
                  <td colSpan={4} className={cn(CELL, "text-dim")}>
                    {MISSING[r.missing ?? "history"]}
                  </td>
                </tr>
              );
            }
            const on = r.symbol === picked;
            return (
              // The button in the first cell is the control. The rest of the
              // row only makes it easier to hit.
              <tr
                key={r.symbol}
                onClick={() => onOpen(r.symbol)}
                className={cn(ROW, "cursor-pointer transition-colors hover:bg-surface", on && "bg-surface")}
              >
                <th scope="row" className="py-3 text-left font-normal sm:pl-3">
                  <button type="button" aria-pressed={on} className="text-left">
                    {name}
                    <span className="block text-[14px] lg:hidden">
                      <ReadingWord reading={latest} />
                    </span>
                  </button>
                </th>
                <td className={CELL}>
                  <div className="font-semibold">{times(latest.views / latest.usualViews)}</div>
                  <div className="text-[14px] text-dim">{latest.views.toLocaleString("en-US")}</div>
                </td>
                <td className={CELL}>
                  <div className="font-semibold">{signed(latest.change * 100, 1, "%")}</div>
                  <div className="text-[14px] text-dim">usual {(latest.usualMove * 100).toFixed(1)}%</div>
                </td>
                <td className={CELL}>
                  <GapHistory bars={histories[r.symbol] ?? []} days={days} max={max} latest={latest.gap} />
                </td>
                <td className={cn(CELL, "max-lg:hidden sm:pr-3")}>
                  <ReadingWord reading={latest} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function ReadingWord({ reading }: { reading: ScoredDay }) {
  const call = reading.verdict === "loud-not-priced";
  return (
    <span className={call ? "font-semibold text-ink" : "text-dim"}>
      {call && <span aria-hidden className="mr-2 inline-block size-[9px] rounded-full bg-signal" />}
      {VERDICT_WORDS[reading.verdict]}
    </span>
  );
}
