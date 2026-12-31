"use client";

import { useState } from "react";
import { LOUD_AT } from "@/lib/scoreboard";
import type { BoardRow } from "@/lib/scoreboard-data";
import { signed } from "@/lib/format";
import { cn } from "@/lib/utils";
import { longDate, times } from "./words";

type Scored = BoardRow & { latest: NonNullable<BoardRow["latest"]> };

/** Drawn twice, because type can't shrink with the plot: one box for wide screens, one for a phone. */
const WIDE = { w: 1000, h: 440, left: 10, right: 60, top: 14, bottom: 34, text: 17, row: 21, xMin: -1.5, cls: "max-md:hidden" };
const PHONE = { w: 360, h: 400, left: 6, right: 44, top: 12, bottom: 30, text: 14, row: 17, xMin: -2, cls: "md:hidden" };

/**
 * Every asset by how far attention and price each sit from usual. Up is louder,
 * right is a bigger price move, so the calls this page makes are top left.
 */
export function GapField({ rows }: { rows: Scored[] }) {
  const [on, setOn] = useState<string | null>(null);
  const picked = rows.find((r) => r.symbol === on) ?? null;
  return (
    <figure>
      <Plot box={WIDE} rows={rows} on={on} setOn={setOn} />
      <Plot box={PHONE} rows={rows} on={on} setOn={setOn} />
      <figcaption className="mt-2 min-h-[3em] text-[14px] text-dim sm:min-h-[1.5em]" aria-live="polite">
        {picked ? (
          <>
            <span className="font-semibold text-ink">{picked.name}</span> on {longDate(picked.latest.date)}: views{" "}
            {times(picked.latest.views / picked.latest.usualViews)} usual, price {signed(picked.latest.change * 100, 1, "%")}.
          </>
        ) : (
          "Higher means more people looked it up than usual. Further right means a bigger price move than usual, up or down."
        )}
      </figcaption>
    </figure>
  );
}

function Plot({
  box,
  rows,
  on,
  setOn,
}: {
  box: typeof WIDE;
  rows: Scored[];
  on: string | null;
  setOn: (s: string | null) => void;
}) {
  const plotW = box.w - box.left - box.right;
  const plotH = box.h - box.top - box.bottom;
  // A price can't move less than nothing, so little sits far left. The left
  // edge is set by the room the "Loud, not priced" label needs.
  const xMax = Math.max(2.5, ...rows.map((r) => r.latest.move + 0.3));
  const x = (v: number) => box.left + ((Math.max(box.xMin, v) - box.xMin) / (xMax - box.xMin)) * plotW;
  const yMin = Math.min(-2, ...rows.map((r) => r.latest.attention - 0.3));
  // Headroom keeps the loudest point clear of that label.
  const yMax = Math.max(2.5, ...rows.map((r) => r.latest.attention + 0.8));
  const y = (v: number) => box.top + ((yMax - v) / (yMax - yMin)) * plotH;

  // Labels sit right of their dot and are pushed down until they clear the one above.
  const labels: { symbol: string; x: number; y: number }[] = [];
  for (const r of [...rows].sort((a, b) => b.latest.attention - a.latest.attention)) {
    const at = { symbol: r.symbol, x: x(r.latest.move) + 11, y: y(r.latest.attention) };
    const width = box.text * 3.2;
    for (const l of labels) if (Math.abs(l.x - at.x) < width && at.y - l.y < box.row) at.y = l.y + box.row;
    labels.push(at);
  }

  return (
    <svg
      viewBox={`0 0 ${box.w} ${box.h}`}
      className={cn("block h-auto w-full", box.cls)}
      role="img"
      aria-label="Each asset by attention and price move against usual. The table below holds the same numbers."
      onPointerLeave={() => setOn(null)}
    >
      <rect x={box.left} y={box.top} width={x(0) - box.left} height={y(LOUD_AT) - box.top} fill="var(--surface)" />
      <text x={box.left + 12} y={box.top + box.row + 2} fontSize={box.text} fontWeight={600} fill="var(--ink)">
        Loud, not priced
      </text>
      <line x1={box.left} x2={box.w - box.right} y1={y(0)} y2={y(0)} stroke="var(--line)" />
      <line x1={x(0)} x2={x(0)} y1={box.top} y2={box.h - box.bottom} stroke="var(--line)" />
      <text x={box.w - box.right} y={y(0) - 7} textAnchor="end" fontSize={box.text - 3} fill="var(--dim)">
        Usual attention
      </text>
      <text x={x(0)} y={box.h - 9} textAnchor="middle" fontSize={box.text - 3} fill="var(--dim)">
        Usual price move
      </text>
      {rows.map((r) => {
        const label = labels.find((l) => l.symbol === r.symbol)!;
        const cx = x(r.latest.move);
        const cy = y(r.latest.attention);
        const call = r.latest.verdict === "loud-not-priced";
        return (
          <g
            key={r.symbol}
            onPointerEnter={() => setOn(r.symbol)}
            onClick={() => setOn(r.symbol)}
            opacity={on && on !== r.symbol ? 0.45 : 1}
          >
            <circle cx={cx} cy={cy} r={22} fill="transparent" />
            {label.y - cy > 6 && <line x1={cx} y1={cy} x2={label.x - 2} y2={label.y} stroke="var(--line)" />}
            <circle cx={cx} cy={cy} r={6} fill={call ? "var(--signal)" : "var(--dim)"} stroke="var(--matte)" strokeWidth={2} />
            <text
              x={label.x}
              y={label.y + box.text * 0.35}
              fontSize={box.text}
              fontWeight={call ? 700 : 500}
              fill={call ? "var(--ink)" : "var(--soft)"}
            >
              {r.symbol}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
