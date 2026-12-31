"use client";

import { useState, type PointerEvent } from "react";
import { signed } from "@/lib/format";
import type { GapBar } from "./series";
import { longDate } from "./words";

const STEP = 4;
const H = 52;

/**
 * An asset's gap now, beside its gap on each of the last days. Every row is
 * drawn to the same scale. Pointing at a day puts that day's number in place
 * of the latest one.
 */
export function GapHistory({ bars, days, max, latest }: { bars: GapBar[]; days: number; max: number; latest: number }) {
  const [on, setOn] = useState<GapBar | null>(null);
  const w = days * STEP;
  const mid = H / 2;

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const day = ((e.clientX - box.left) / box.width) * days - 0.5;
    setOn(bars.reduce<GapBar | null>((best, b) => (!best || Math.abs(b.day - day) < Math.abs(best.day - day) ? b : best), null));
  };

  return (
    <div className="flex items-center justify-end gap-6">
      <svg
        viewBox={`0 0 ${w} ${H}`}
        width={w}
        height={H}
        className="max-md:hidden"
        role="img"
        aria-label={`Gap on each of the last ${days} days, ${bars.filter((b) => b.call).length} of them calls.`}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setOn(null)}
      >
        <rect width={w} height={H} fill="transparent" />
        <line x1={0} x2={w} y1={mid} y2={mid} stroke="var(--line)" />
        {bars.map((b) => {
          const tall = Math.max(1, (Math.abs(b.gap) / max) * (mid - 1));
          return (
            <rect
              key={b.date}
              x={b.day * STEP}
              y={b.gap >= 0 ? mid - tall : mid}
              width={STEP - 1}
              height={tall}
              fill={b.call ? "var(--signal)" : on === b ? "var(--ink)" : "#6f6f6b"}
            />
          );
        })}
      </svg>
      <div className="md:w-[5.2em]">
        <div className="font-semibold">{signed(on ? on.gap : latest, 1)}</div>
        <div className="text-[14px] text-dim max-md:hidden">{on ? longDate(on.date) : "latest"}</div>
      </div>
    </div>
  );
}
