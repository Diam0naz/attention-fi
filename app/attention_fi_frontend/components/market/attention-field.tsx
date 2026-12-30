"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { POINTS_PER_DAY, valueAt, type FieldEntry } from "@/lib/mindshare-history";

/**
 * The attention field.
 *
 * Each account is a band whose thickness is its share, running up to its own
 * name, and the name is set to fill the band: size from the band's height,
 * width from Archivo's width axis. So the biggest account really is the biggest
 * word on the page, and a glance ranks the market before anything is read.
 */

/** How many samples each band's edge is drawn with. */
const EDGE = 46;
const WEEK = 7 * POINTS_PER_DAY;
const SIGNAL = "#00ff85";
const MATTE = "#0a0a0a";
const INK = "#f5f5f2";

/** Light at the top of the ranking, sinking into the background towards the
 *  bottom. Green is reserved for the band being talked about. */
export function tone(i: number, n: number): { bg: string; ink: string } {
  const l = Math.round(236 - Math.pow(i / (n - 1 || 1), 0.72) * 206);
  return { bg: `rgb(${l},${l},${l - 2})`, ink: l > 118 ? MATTE : INK };
}

type Widths = Record<string, [narrow: number, wide: number]>;

/** Each name's width per pixel of font size, at both ends of the width axis. */
function useNameWidths(names: string): Widths {
  const [widths, setWidths] = useState<Widths>({});
  useEffect(() => {
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (cancelled) return;
      const probe = document.createElement("span");
      probe.style.cssText =
        "position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;font-size:100px;font-weight:640;letter-spacing:-0.025em;font-family:var(--font-sans)";
      document.body.append(probe);
      const next: Widths = {};
      for (const name of names.split("\n")) {
        probe.textContent = name;
        const at = (stretch: string) => {
          probe.style.fontStretch = stretch;
          return probe.offsetWidth / 100;
        };
        next[name] = [at("62%"), at("125%")];
      }
      probe.remove();
      setWidths(next);
    });
    return () => {
      cancelled = true;
    };
  }, [names]);
  return widths;
}

function fitName(widths: Widths, name: string, height: number, room: number) {
  const [narrow, wide] = widths[name] ?? [name.length * 0.42, name.length * 0.72];
  let size = Math.min(height * 0.8, 190);
  let stretch = 62 + ((room / size - narrow) / (wide - narrow || 1)) * 63;
  if (stretch < 62) {
    size = room / narrow;
    stretch = 62;
  }
  return { size: Math.max(0, size), stretch: Math.min(125, stretch) };
}

export function AttentionField({
  entries,
  times,
  position,
  focus,
  onHover,
  dim,
  linked = true,
  /** Fraction of the width given to the bands; the names take the rest. */
  split = 0.56,
  digits = 1,
  className,
}: {
  entries: FieldEntry[];
  times: number[];
  position: number;
  /** The handle drawn in green. */
  focus: string | null;
  onHover?: (handle: string | null) => void;
  /** Handles to push into the background, when a category is picked. */
  dim?: (entry: FieldEntry) => boolean;
  linked?: boolean;
  split?: number;
  digits?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [tip, setTip] = useState<{ x: number; y: number; at: number; band: number } | null>(null);
  const widths = useNameWidths(useMemo(() => entries.map((e) => e.handle).join("\n"), [entries]));

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w: W, h: H } = box;
  const flow = Math.round(W * (W < 620 ? split * 0.5 : split));
  const span = Math.min(WEEK, times.length - 1);

  // Band edges at every sample, as heights that fill the box exactly.
  const columns = Array.from({ length: EDGE }, (_, p) => {
    const i = position - span + (p / (EDGE - 1)) * span;
    const v = entries.map((e) => valueAt(e.values, i));
    const sum = v.reduce((a, b) => a + b, 0) || 1;
    return v.map((x) => (x / sum) * H);
  });
  const tops = new Array<number>(EDGE).fill(0);
  const bands = entries.map((e, i) => {
    let upper = "";
    let lower = "";
    for (let p = 0; p < EDGE; p++) {
      const x = ((p / (EDGE - 1)) * flow).toFixed(1);
      const top = tops[p]!;
      const bottom = top + columns[p]![i]!;
      upper += `${p ? "L" : "M"}${x} ${top.toFixed(1)}`;
      lower = `L${x} ${bottom.toFixed(1)}${lower}`;
      tops[p] = bottom;
    }
    const height = columns[EDGE - 1]![i]!;
    const colors =
      e.handle === focus
        ? { bg: SIGNAL, ink: MATTE }
        : dim?.(e)
          ? { bg: "#141414", ink: "#6f6f6b" }
          : tone(i, entries.length);
    return { e, d: `${upper}${lower}Z`, height, top: tops[EDGE - 1]! - height, ...colors };
  });

  function readout(ev: PointerEvent<SVGSVGElement>) {
    const r = ev.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    const at = position - span + ((ev.clientX - r.left) / r.width) * span;
    const v = entries.map((e) => valueAt(e.values, at));
    const sum = v.reduce((a, b) => a + b, 0) || 1;
    const y = (ev.clientY - r.top) / r.height;
    let acc = 0;
    let band = v.length - 1;
    for (let i = 0; i < v.length; i++) {
      acc += v[i]! / sum;
      if (acc >= y) {
        band = i;
        break;
      }
    }
    setTip({ x: ev.clientX, y: ev.clientY, at, band });
  }

  return (
    <div
      ref={ref}
      className={cn("relative touch-pan-y overflow-hidden bg-matte", className)}
      onPointerLeave={() => {
        setTip(null);
        onHover?.(null);
      }}
    >
      {W > 0 && (
        <>
          <svg
            aria-hidden
            width={flow}
            height={H}
            viewBox={`0 0 ${flow} ${H}`}
            preserveAspectRatio="none"
            className="absolute top-0 left-0 block"
            onPointerMove={readout}
            onPointerDown={readout}
          >
            {bands.map((b) => (
              <path key={b.e.handle} d={b.d} fill={b.bg} stroke={MATTE} strokeWidth={1} />
            ))}
          </svg>
          <ul>
            {bands.map((b) => {
              const share = valueAt(b.e.values, position);
              const readable = b.height > 16;
              const pct = Math.max(13, Math.min(26, b.height * 0.4));
              const room = W - flow - 34 - (readable ? pct * (2.2 + digits) + 18 : 0);
              const { size, stretch } = fitName(widths, b.e.handle, b.height, Math.max(20, room));
              const row = (
                <>
                  <b
                    className="overflow-hidden pb-[0.04em] font-[640] tracking-[-0.025em]"
                    style={{
                      fontSize: size,
                      fontStretch: `${stretch.toFixed(1)}%`,
                      lineHeight: `${b.height}px`,
                      visibility: readable ? "visible" : "hidden",
                    }}
                  >
                    {b.e.handle}
                  </b>
                  <span
                    className="font-semibold font-stretch-[92%]"
                    style={{ fontSize: pct, visibility: readable ? "visible" : "hidden" }}
                  >
                    {share.toFixed(digits)}%
                  </span>
                </>
              );
              const cls =
                "absolute inset-x-0 top-0 flex h-full items-center justify-between gap-3 overflow-hidden pr-[max(14px,1.6vw)] pl-3 whitespace-nowrap focus-visible:-outline-offset-4";
              return (
                <li
                  key={b.e.handle}
                  className="absolute right-0 border-t border-matte"
                  style={{ top: b.top, height: Math.max(1, b.height), left: flow - 1, background: b.bg, color: b.ink }}
                  onPointerEnter={(ev) => {
                    setTip(null);
                    if (ev.pointerType !== "touch" && !b.e.others) onHover?.(b.e.handle);
                  }}
                >
                  {linked && !b.e.others ? (
                    <Link
                      href={`/token/${b.e.handle}`}
                      aria-label={`${b.e.handle}, ${share.toFixed(digits)}% of attention`}
                      className={cls}
                      onFocus={(ev) => ev.currentTarget.matches(":focus-visible") && onHover?.(b.e.handle)}
                      onBlur={() => onHover?.(null)}
                    >
                      {row}
                    </Link>
                  ) : (
                    <span className={cls}>{row}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {tip && (
        <div
          className="pointer-events-none fixed z-40 min-w-48 bg-black px-3 py-2.5 text-[14px] ring-1 ring-line"
          style={{
            left: Math.max(8, Math.min((typeof window === "undefined" ? 0 : window.innerWidth) - 216, tip.x + 14)),
            top: Math.max(8, tip.y - 150),
          }}
        >
          <div className="font-semibold">{momentLabel(times, tip.at)}</div>
          {bands.map(({ e, bg }, i) =>
            Math.abs(i - tip.band) > 2 ? null : (
              <div
                key={e.handle}
                className={cn("flex items-center justify-between gap-4", i === tip.band ? "font-semibold" : "text-dim")}
              >
                <span className="flex items-center gap-2">
                  <i className="size-2.5" style={{ background: bg }} />
                  {e.handle}
                </span>
                <span>{valueAt(e.values, tip.at).toFixed(digits)}%</span>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** "Mon, Dec 28" for a position on the shared time axis. */
export function momentLabel(times: readonly number[], at: number): string {
  if (times.length === 0) return "";
  return new Date(valueAt(times, at) * 1000).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
