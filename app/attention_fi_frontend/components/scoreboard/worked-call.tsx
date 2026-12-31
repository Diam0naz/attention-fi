import type { ReactNode } from "react";
import { PlayOnce } from "@/components/landing/play-once";
import { signed } from "@/lib/format";
import { addDays, type ScoredDay } from "@/lib/scoreboard";
import { cn } from "@/lib/utils";
import { longDate, times } from "./words";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

/** One real call from the first reading to the result, in the order it happened. */
export function WorkedCall({ call, outcome }: { call: ScoredDay; outcome: NonNullable<ScoredDay["outcome"]> }) {
  const day = weekday.format(new Date(`${call.date}T00:00:00Z`));
  const size = Math.abs(call.change);
  const then = Math.abs(outcome.change);
  return (
    <ol className="mt-8 grid gap-x-10 gap-y-11 sm:grid-cols-2 xl:grid-cols-4">
      <Panel at={0} date={call.date} title="Attention jumps" figure={`${times(call.views / call.usualViews)} usual`}>
        <Pair
          usual={[`Usual ${day}`, call.usualViews, `${Math.round(call.usualViews).toLocaleString("en-US")} views`]}
          actual={["That day", call.views, `${call.views.toLocaleString("en-US")} views`]}
        />
      </Panel>
      <Panel at={1} date={call.date} title="The price doesn’t" figure={signed(call.change * 100, 1, "%")}>
        <Pair
          usual={["Usual move", call.usualMove, percent(call.usualMove)]}
          actual={["That day", size, percent(size)]}
          max={Math.max(call.usualMove, size, then)}
        />
      </Panel>
      <Panel at={2} date={addDays(call.date, 1)} title="That gap is a call" figure={signed(call.gap, 1)}>
        <Scores attention={call.attention} move={call.move} />
      </Panel>
      <Panel
        at={3}
        date={outcome.date}
        title={outcome.moved ? "The price moves" : "The price stays calm"}
        figure={signed(outcome.change * 100, 1, "%")}
      >
        <Pair
          usual={["Usual move", call.usualMove, percent(call.usualMove)]}
          actual={["That day", then, percent(then)]}
          max={Math.max(call.usualMove, size, then)}
        />
      </Panel>
    </ol>
  );
}

function Panel({ at, date, title, figure, children }: { at: number; date: string; title: string; figure: string; children: ReactNode }) {
  return (
    <li>
      <PlayOnce ms={1200 + at * 250}>
        <div className="border-t border-line pt-3 text-[14px] text-dim">{longDate(date)}</div>
        <h3 className="mt-1 text-[20px] font-semibold">{title}</h3>
        <div className="mt-4 text-[34px] leading-none font-[620] tracking-[-0.02em]">{figure}</div>
        <div className="mt-6 grid gap-3" style={{ "--at": `${at * 0.25}s` } as React.CSSProperties}>
          {children}
        </div>
      </PlayOnce>
    </li>
  );
}

type Row = [label: string, value: number, text: string];

function Pair({ usual, actual, max = Math.max(usual[1], actual[1]) }: { usual: Row; actual: Row; max?: number }) {
  return (
    <>
      {[usual, actual].map(([label, value, text], i) => (
        <div key={label}>
          <Label name={label} value={text} />
          <div className="mt-1.5 h-2.5">
            <Bar from={0} width={max === 0 ? 0 : value / max} className={i === 0 ? "bg-[#6f6f6b]" : "bg-ink"} />
          </div>
        </div>
      ))}
    </>
  );
}

/** Both scores from the same zero, and the distance between their ends. */
function Scores({ attention, move }: { attention: number; move: number }) {
  const min = Math.min(0, move);
  const span = Math.max(attention, 0) - min || 1;
  const at = (v: number) => (v - min) / span;
  return (
    <>
      <div>
        <Label name="Attention score" value={signed(attention, 1)} />
        <div className="mt-1.5 h-2.5">
          <Bar from={at(0)} width={at(attention) - at(0)} className="bg-ink" />
        </div>
      </div>
      <div>
        <Label name="Price score" value={signed(move, 1)} />
        <div className="mt-1.5 h-2.5">
          <Bar from={at(move)} width={at(0) - at(move)} className="origin-right bg-[#6f6f6b]" />
        </div>
      </div>
      <div>
        <Label name="Gap between them" value={signed(attention - move, 1)} />
        <div className="mt-1.5 h-2.5">
          <Bar from={at(move)} width={at(attention) - at(move)} className="bg-signal" late />
        </div>
      </div>
    </>
  );
}

function Label({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-[14px]">
      <span className="text-dim">{name}</span>
      <span>{value}</span>
    </div>
  );
}

function Bar({ from, width, className, late = false }: { from: number; width: number; className: string; late?: boolean }) {
  return (
    <div
      aria-hidden
      className={cn("af-tier h-full min-w-px origin-left", className)}
      style={{
        marginLeft: `${from * 100}%`,
        width: `${width * 100}%`,
        animationDelay: late ? "calc(var(--at) + 0.5s)" : "var(--at)",
      }}
    />
  );
}
