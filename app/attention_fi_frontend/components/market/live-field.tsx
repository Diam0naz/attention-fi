"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AttentionField, momentLabel } from "@/components/market/attention-field";
import { POINTS_PER_DAY, pointsOver, valueAt, type FieldData, type FieldEntry } from "@/lib/mindshare-history";
import { signed } from "@/lib/format";
import { useField } from "@/lib/use-mindshare-history";
import { cn } from "@/lib/utils";
import type { Vertical } from "@/lib/mock-data";

const WEEK = 7 * POINTS_PER_DAY;

/** Who moved, by how much, and who moved the other way. */
function Story({ field, position, handle }: { field: FieldData; position: number; handle: string }) {
  const span = Math.min(WEEK, field.times.length - 1);
  const days = span / POINTS_PER_DAY;
  const digits = field.whole ? 1 : 2;
  const named = field.entries.filter((e) => !e.others);
  const me = named.find((e) => e.handle === handle);
  if (!me) return null;

  // Not a full day of readings yet, so there is no movement to describe.
  if (days < 1) {
    return (
      <>
        <b className="font-semibold text-signal">{me.handle}</b> holds {valueAt(me.values, position).toFixed(digits)}%
        right now. Movement shows up here once a day of readings is in.
      </>
    );
  }

  const change = pointsOver(me.values, position, days);
  const against = named
    .filter((e) => e !== me)
    .map((e) => ({ handle: e.handle, d: pointsOver(e.values, position, days) }))
    .filter((e) => e.d * change < 0)
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
    .slice(0, 2)
    .map((e) => `${e.handle} (${signed(e.d, digits)})`)
    .join(" and ");
  const when = Math.round(days) === 1 ? "in the last day" : `in the last ${Math.round(days)} days`;

  return (
    <>
      <b className="font-semibold text-signal">{me.handle}</b> {change >= 0 ? "gained" : "lost"}{" "}
      {Math.abs(change).toFixed(digits)} points {when}.
      {against && ` The biggest ${change >= 0 ? "drops" : "gains"} on the other side: ${against}.`}
    </>
  );
}

/**
 * The field with everything around it that moves: the sentence, the slider and
 * the opening replay. Used by the landing page and the market.
 */
export function LiveField({
  replay = false,
  vertical = "All",
  linked = true,
  className,
  controlsClassName,
}: {
  /** Play the last three weeks once on arrival. */
  replay?: boolean;
  vertical?: Vertical;
  linked?: boolean;
  className?: string;
  controlsClassName?: string;
}) {
  const { field, failed } = useField();

  if (!field) {
    return (
      <>
        <div className={cn("grid place-items-center bg-surface", className)}>
          <p className="px-4 text-dim">
            {failed ? "Attention readings didn't load. This page tries again every few minutes." : "Reading attention…"}
          </p>
        </div>
        <div className={cn("mt-4 min-h-24", controlsClassName)} />
      </>
    );
  }
  return (
    <Ready
      field={field}
      replay={replay}
      vertical={vertical}
      linked={linked}
      className={className}
      controlsClassName={controlsClassName}
    />
  );
}

function Ready({
  field,
  replay,
  vertical,
  linked,
  className,
  controlsClassName,
}: {
  field: FieldData;
  replay: boolean;
  vertical: Vertical;
  linked: boolean;
  className?: string;
  controlsClassName?: string;
}) {
  const end = field.times.length - 1;
  const first = Math.min(WEEK, end);
  // Null means "now", so new readings arriving keep the field at the present
  // instead of leaving it parked at what used to be the last point.
  const [chosen, setChosen] = useState<number | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const frame = useRef(0);
  const played = useRef(false);
  const position = chosen === null ? end : Math.min(chosen, end);

  useEffect(() => {
    if (!replay || played.current || end <= first) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    played.current = true;
    const from = Math.max(first, end - 20 * POINTS_PER_DAY);
    let started = 0;
    const step = (now: number) => {
      started ||= now;
      const k = Math.min(1, (now - started) / 3000);
      setChosen(k < 1 ? from + (end - from) * (1 - Math.pow(1 - k, 3)) : null);
      if (k < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [replay, end, first]);

  // With nothing hovered, the story is about whoever rose the most.
  const mover = useMemo(() => {
    const span = Math.min(7, end / POINTS_PER_DAY);
    let best: FieldEntry | null = null;
    for (const e of field.entries) {
      if (e.others) continue;
      if (!best || pointsOver(e.values, position, span) > pointsOver(best.values, position, span)) best = e;
    }
    return best?.handle ?? null;
  }, [field.entries, position, end]);
  const subject = hovered ?? mover;

  return (
    <>
      <AttentionField
        entries={field.entries}
        times={field.times}
        position={position}
        focus={subject}
        onHover={setHovered}
        dim={vertical === "All" ? undefined : (e) => e.vertical !== vertical}
        linked={linked}
        digits={field.whole ? 1 : 2}
        className={className}
      />
      <div className={cn("mt-4", controlsClassName)}>
        <p className="min-h-[3em] max-w-[72ch] text-[18px] md:min-h-0">
          {subject && <Story field={field} position={position} handle={subject} />}
        </p>
        {end > first && (
          <div className="mt-1.5 grid items-center gap-x-7 sm:grid-cols-[minmax(0,1fr)_110px]">
            <input
              type="range"
              className="af-scrub"
              min={first}
              max={end}
              step={0.25}
              value={position}
              aria-label="Move through the recorded days"
              aria-valuetext={position >= end - 0.5 ? "Now" : momentLabel(field.times, position)}
              onChange={(e) => {
                cancelAnimationFrame(frame.current);
                const next = Number(e.target.value);
                setChosen(next >= end - 0.25 ? null : next);
              }}
            />
            <span className="text-dim sm:text-right">
              {position >= end - 0.5 ? "Now" : momentLabel(field.times, position)}
            </span>
          </div>
        )}
        <p className="mt-1 text-[14px] text-dim">
          {field.measured
            ? "Measured from live posts, as shares of the accounts tracked here."
            : "Simulated numbers, for illustration. No live source of posts is connected, so sizes only compare these accounts with each other."}
        </p>
      </div>
    </>
  );
}
