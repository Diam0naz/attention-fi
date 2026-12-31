"use client";

import { useState } from "react";
import { signed } from "@/lib/format";
import type { ScoredDay } from "@/lib/scoreboard";
import { cn } from "@/lib/utils";
import { callState, type CallState } from "./series";
import { longDate, times } from "./words";

const DOT: Record<CallState, string> = {
  moved: "bg-signal",
  still: "border-[1.5px] border-[#8c8c88]",
  open: "border-[1.5px] border-dashed border-[#8c8c88]",
};

const monthName = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });

/** Every call as one dot, stacked by month: filled when the price then moved. */
export function CallDots({
  months,
  names,
  counts,
}: {
  months: { month: string; calls: ScoredDay[] }[];
  names: Record<string, string>;
  counts: Record<CallState, number>;
}) {
  const [on, setOn] = useState<ScoredDay | null>(null);
  return (
    <figure className="mt-7">
      <div
        role="img"
        aria-label={`${counts.moved} calls where the price then moved more than usual, ${counts.still} where it didn’t, ${counts.open} still open.`}
        className="flex items-end justify-between gap-1 border-b border-line"
        onPointerLeave={() => setOn(null)}
      >
        {months.map((m) => (
          // Three across, filling from the bottom up.
          <div key={m.month} className="flex w-[39px] shrink-0 flex-wrap-reverse content-start pb-1.5 sm:w-[54px]">
            {m.calls.map((c) => (
              <span
                key={`${c.symbol}-${c.date}`}
                className="grid size-[13px] place-items-center sm:size-[18px]"
                onPointerEnter={() => setOn(c)}
                onPointerDown={() => setOn(c)}
              >
                <span
                  className={cn("size-[10px] rounded-full transition-opacity sm:size-[13px]", DOT[callState(c)], on && on !== c && "opacity-40")}
                />
              </span>
            ))}
          </div>
        ))}
      </div>
      <div aria-hidden className="flex justify-between gap-1 pt-2 text-[14px] text-dim">
        {months.map((m) => (
          <span key={m.month} className="w-[39px] shrink-0 sm:w-[54px]">
            {monthName.format(new Date(`${m.month}-01T00:00:00Z`))}
          </span>
        ))}
      </div>
      <figcaption className="mt-4 min-h-[3em] text-[14px] text-dim sm:min-h-[1.5em]" aria-live="polite">
        {on ? (
          <>
            <span className="font-semibold text-ink">{names[on.symbol]}</span>, {longDate(on.date)}: views{" "}
            {times(on.views / on.usualViews)} usual.{" "}
            {on.outcome
              ? `Then the price moved ${signed(on.outcome.change * 100, 1, "%")}, against a usual ${(on.usualMove * 100).toFixed(1)}%.`
              : "Still open."}
          </>
        ) : (
          <span className="flex flex-wrap gap-x-6 gap-y-1">
            <Key state="moved">{counts.moved} moved more than usual</Key>
            <Key state="still">{counts.still} didn’t</Key>
            {counts.open > 0 && <Key state="open">{counts.open} still open</Key>}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

function Key({ state, children }: { state: CallState; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden className={cn("size-[11px] rounded-full", DOT[state])} />
      {children}
    </span>
  );
}
