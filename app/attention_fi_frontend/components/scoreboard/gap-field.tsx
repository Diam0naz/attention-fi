import { placeLabels } from "@/lib/label-placement";
import { LOUD_AT } from "@/lib/scoreboard";
import type { BoardRow } from "@/lib/scoreboard-data";
import { cn } from "@/lib/utils";

type Scored = BoardRow & { latest: NonNullable<BoardRow["latest"]> };

/** Drawn twice, because type can't shrink with the plot: one box for wide screens, one for a phone. */
const WIDE = {
  w: 760,
  h: 460,
  left: 2,
  right: 52,
  top: 4,
  bottom: 34,
  text: 17,
  row: 21,
  xMin: -1.5,
  cls: "max-md:hidden",
};
const PHONE = {
  w: 360,
  h: 400,
  left: 6,
  right: 44,
  top: 12,
  bottom: 30,
  text: 14,
  row: 17,
  xMin: -2,
  cls: "md:hidden",
};

/**
 * Every asset by how far attention and price each sit from usual. Up is louder,
 * right is a bigger price move, so the calls this page makes are top left.
 */
export function GapField({
  rows,
  picked,
  onPick,
}: {
  rows: Scored[];
  picked: string;
  onPick: (symbol: string) => void;
}) {
  return (
    <figure>
      <Plot box={WIDE} rows={rows} picked={picked} onPick={onPick} />
      <Plot box={PHONE} rows={rows} picked={picked} onPick={onPick} />
      <figcaption className="mt-2 max-w-[62ch] text-[14px] text-dim">
        Higher means more people looked it up than usual. Further right means a bigger price move than usual, up or
        down. Pick one to see its last 60 days.
      </figcaption>
    </figure>
  );
}

function Plot({
  box,
  rows,
  picked,
  onPick,
}: {
  box: typeof WIDE;
  rows: Scored[];
  picked: string;
  onPick: (symbol: string) => void;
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

  const small = box.text - 3;
  const labels = placeLabels(
    rows.map((r) => ({ id: r.symbol, x: x(r.latest.move), y: y(r.latest.attention) })),
    box.text,
    { left: box.left, right: box.w, top: box.top, bottom: box.h - box.bottom },
    [
      // The chart's own words.
      { x0: box.left, x1: box.left + 12 + box.text * 8.5, y0: box.top, y1: box.top + box.row + 8 },
      { x0: box.w - box.right - small * 7.5, x1: box.w - box.right, y0: y(0) - 7 - small, y1: y(0) },
    ],
  );

  return (
    <svg
      viewBox={`0 0 ${box.w} ${box.h}`}
      className={cn("block h-auto w-full", box.cls)}
      role="img"
      aria-label="Each asset by attention and price move against usual. The table below holds the same numbers."
    >
      <rect x={box.left} y={box.top} width={x(0) - box.left} height={y(LOUD_AT) - box.top} fill="var(--surface)" />
      <text x={box.left + 12} y={box.top + box.row + 2} fontSize={box.text} fontWeight={600} fill="var(--ink)">
        Loud, not priced
      </text>
      <line x1={box.left} x2={box.w - box.right} y1={y(0)} y2={y(0)} stroke="var(--line)" />
      <line x1={x(0)} x2={x(0)} y1={box.top} y2={box.h - box.bottom} stroke="var(--line)" />
      <text x={box.w - box.right} y={y(0) - 7} textAnchor="end" fontSize={small} fill="var(--dim)">
        Usual attention
      </text>
      <text x={x(0)} y={box.h - 9} textAnchor="middle" fontSize={small} fill="var(--dim)">
        Usual price move
      </text>
      {rows.map((r) => {
        const label = labels.find((l) => l.id === r.symbol)!;
        const cx = x(r.latest.move);
        const cy = y(r.latest.attention);
        const call = r.latest.verdict === "loud-not-priced";
        const on = r.symbol === picked;
        return (
          <g
            key={r.symbol}
            className="cursor-pointer"
            onPointerEnter={(e) => e.pointerType === "mouse" && onPick(r.symbol)}
            onClick={() => onPick(r.symbol)}
          >
            <circle cx={cx} cy={cy} r={22} fill="transparent" />
            {label.far && (
              <line
                x1={cx}
                y1={cy}
                x2={label.x > cx ? label.x - 2 : label.x + label.width + 2}
                y2={label.y}
                stroke="var(--dim)"
                strokeOpacity={0.5}
              />
            )}
            {on && <circle cx={cx} cy={cy} r={11} fill="none" stroke="var(--ink)" strokeWidth={1.5} />}
            <circle
              cx={cx}
              cy={cy}
              r={6}
              fill={call ? "var(--signal)" : "var(--dim)"}
              stroke="var(--matte)"
              strokeWidth={2}
            />
            <text
              x={label.x}
              y={label.y + box.text * 0.35}
              fontSize={box.text}
              fontWeight={call || on ? 700 : 500}
              fill={call || on ? "var(--ink)" : "var(--soft)"}
              stroke="var(--matte)"
              strokeWidth={4}
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {r.symbol}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
