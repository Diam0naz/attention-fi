"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { signed } from "@/lib/format";
import { SCORE_CAP } from "@/lib/scoreboard";
import type { BoardRow } from "@/lib/scoreboard-data";
import type { GapBar } from "./series";
import { longDate, times, VERDICT_WORDS } from "./words";

const W = 560;
const H = 260;
const PAD = 8;

/**
 * One asset up close: attention and price move against usual on each of the
 * last days, with the gap between them drawn as the gap between them. Pointing
 * at a day, or the arrow keys, reads that day out in place of the latest one.
 */
export function AssetPanel({ row, bars, days }: { row: BoardRow; bars: GapBar[]; days: number }) {
  const [on, setOn] = useState<number | null>(null);
  const last = bars.length - 1;
  const at = on === null || on > last ? last : on;
  const bar = bars[at];
  if (!bar) return null;

  const step = (W - 2 * PAD) / (days - 1);
  const x = (b: GapBar) => PAD + b.day * step;
  // Room for every score shown, and never less than one either side of usual.
  const top = Math.min(SCORE_CAP, Math.max(1.5, ...bars.map((b) => Math.max(b.attention, b.move)))) + 0.3;
  const low = Math.max(-SCORE_CAP, Math.min(-1.5, ...bars.map((b) => Math.min(b.attention, b.move)))) - 0.3;
  const y = (v: number) => ((top - v) / (top - low)) * H;
  const line = (of: (b: GapBar) => number) => bars.map((b) => `${x(b).toFixed(1)},${y(of(b)).toFixed(1)}`).join(" ");

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const day = (((e.clientX - box.left) / box.width) * W - PAD) / step;
    setOn(bars.reduce((best, b, i) => (Math.abs(b.day - day) < Math.abs(bars[best]!.day - day) ? i : best), 0));
  };
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setOn(Math.max(0, Math.min(last, to)));
  };

  const reading = `Attention ${signed(bar.attention, 1)}, price move ${signed(bar.move, 1)}, gap ${signed(bar.gap, 1)}`;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="text-[24px] font-semibold">{row.name}</h3>
        <span className={bar.call ? "font-semibold text-ink" : "text-dim"}>
          {bar.call && <span aria-hidden className="mr-2 inline-block size-[9px] rounded-full bg-signal" />}
          {VERDICT_WORDS[bar.verdict]}
        </span>
      </div>
      <p className="mt-1 text-[14px] text-dim">
        {longDate(bar.date)}: views {times(bar.views)} usual, price {signed(bar.change * 100, 1, "%")}
      </p>

      <dl className="mt-5 grid grid-cols-3 gap-4">
        <Figure name="Attention" value={bar.attention} mark="bg-ink" />
        <Figure name="Price move" value={bar.move} mark="bg-[#8c8c88]" />
        <Figure name="Gap" value={bar.gap} mark={bar.call ? "bg-signal" : "bg-[#3d3d3d]"} />
      </dl>

      <div
        role="slider"
        tabIndex={0}
        aria-label={`${row.name}, the last ${days} days`}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={at}
        aria-valuetext={`${longDate(bar.date)}. ${reading}. ${VERDICT_WORDS[bar.verdict]}.`}
        onKeyDown={keys}
        className="mt-5"
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full touch-pan-y"
          aria-hidden
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setOn(null)}
        >
          <rect width={W} height={H} fill="transparent" />
          <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--line)" />
          {bars.map((b) => (
            <line
              key={b.date}
              x1={x(b)}
              x2={x(b)}
              y1={y(b.attention)}
              y2={y(b.move)}
              stroke={b.call ? "var(--signal)" : "#2b2b2b"}
              strokeWidth={b.call ? 5 : 4}
            />
          ))}
          <polyline
            points={line((b) => b.move)}
            fill="none"
            stroke="#8c8c88"
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
          <polyline
            points={line((b) => b.attention)}
            fill="none"
            stroke="var(--ink)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {on !== null && <line x1={x(bar)} x2={x(bar)} y1={0} y2={H} stroke="var(--dim)" strokeOpacity={0.6} />}
          <circle cx={x(bar)} cy={y(bar.move)} r={4} fill="#8c8c88" stroke="var(--matte)" strokeWidth={2} />
          <circle cx={x(bar)} cy={y(bar.attention)} r={5} fill="var(--ink)" stroke="var(--matte)" strokeWidth={2} />
        </svg>
      </div>
      <div aria-hidden className="mt-2 flex justify-between text-[14px] text-dim">
        <span>{longDate(bars[0]!.date)}</span>
        <span>The line across is a usual day</span>
        <span>{longDate(bars[last]!.date)}</span>
      </div>
    </div>
  );
}

function Figure({ name, value, mark }: { name: string; value: number; mark: string }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-[14px] text-dim">
        <span aria-hidden className={`h-[3px] w-3.5 ${mark}`} />
        {name}
      </dt>
      <dd className="mt-1 text-[28px] leading-none font-[620] tracking-[-0.02em]">{signed(value, 1)}</dd>
    </div>
  );
}
