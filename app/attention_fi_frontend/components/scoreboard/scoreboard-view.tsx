import type { ReactNode } from "react";
import { signed } from "@/lib/format";
import { MIN_CALLS, type Rate, type ScoredDay, type TrackRecord } from "@/lib/scoreboard";
import type { Board, BoardRow, SavedRecord } from "@/lib/scoreboard-data";
import { cn } from "@/lib/utils";
import { CallDots } from "./call-dots";
import { Explorer } from "./explorer";
import { callsByMonth, callState, lastGaps } from "./series";
import { CELL, HEAD, ROW } from "./table";
import { longDate, times } from "./words";
import { WorkedCall } from "./worked-call";

const RECENT_CALLS = 6;
const HISTORY_DAYS = 60;
type Scored = BoardRow & { latest: ScoredDay };

export function ScoreboardView({ board }: { board: Board }) {
  const scored = board.rows.filter((r): r is Scored => r.latest !== null);
  const loud = scored.filter((r) => r.latest.verdict === "loud-not-priced");
  const names = new Map(board.rows.map((r) => [r.symbol, r.name]));
  const to = board.span?.to;
  const histories = Object.fromEntries(
    to ? board.rows.map((r) => [r.symbol, lastGaps(board.days, r.symbol, to, HISTORY_DAYS)]) : [],
  );

  return (
    <div className="px-4 pb-10 sm:px-[3vw]">
      <H2>{headline(scored, loud)}</H2>
      <p className="mt-3 max-w-[66ch] text-dim">
        {loud.length === 0 && board.calls[0] && `${lastCall(board.calls[0], names)} `}A call is a question, not a tip:
        the price may jump, fall or do nothing.
      </p>

      <Explorer rows={board.rows} histories={histories} days={HISTORY_DAYS} />
      <Method calls={board.calls} names={names} />

      <div className="mt-16 grid gap-x-14 gap-y-16 xl:grid-cols-2">
        {board.span && <TrackRecordSection record={board.record} span={board.span} />}
        {board.saved && <SavedSection saved={board.saved} />}
      </div>
      {board.calls.length > 0 && <Calls calls={board.calls} names={names} />}
    </div>
  );
}

/** On a day with no call, the last one says what a call looks like. */
function lastCall(call: ScoredDay, names: Map<string, string>): string {
  const made = `The last call was ${names.get(call.symbol)} on ${longDate(call.date)}`;
  if (!call.outcome) return `${made}, and it’s still open.`;
  return `${made}, and the price then moved ${signed(call.outcome.change * 100, 1, "%")} against a usual ${(call.usualMove * 100).toFixed(1)}%.`;
}

function headline(scored: Scored[], loud: Scored[]): string {
  if (scored.length === 0) return "No readings right now";
  if (loud.length === 0) return "Nothing is loud and unpriced today";
  if (loud.length === 1) return `${loud[0]!.name} is loud, but its price had an ordinary day`;
  if (loud.length === 2) return `${loud[0]!.name} and ${loud[1]!.name} are loud, but their prices had an ordinary day`;
  return `${loud.length} of ${scored.length} are loud, but their prices had an ordinary day`;
}

function H2({ children }: { children: ReactNode }) {
  return <h2 className="text-[clamp(24px,2.4vw,32px)] font-semibold">{children}</h2>;
}

const percent = (r: Rate) => (r.calls === 0 ? 0 : (r.hits / r.calls) * 100);

/** Our calls beside the two comparisons that ignore attention. */
function RecordBars({ record }: { record: TrackRecord }) {
  const bars: { label: string; rate: Rate; ours?: boolean }[] = [
    { label: "Loud, not priced", rate: record.loud, ours: true },
    { label: "Price just as calm, normal attention", rate: record.quietPrice },
    { label: "Day after a big price move", rate: record.afterBigMove },
  ];
  return (
    <dl className="mt-6 grid gap-5">
      {bars.map((b) => (
        <div key={b.label}>
          <div className="flex items-baseline justify-between gap-4">
            <dt className={b.ours ? "font-semibold" : "text-soft"}>{b.label}</dt>
            <dd className="whitespace-nowrap">
              <span className="font-semibold">{b.rate.calls === 0 ? "None" : `${percent(b.rate).toFixed(0)}%`}</span>{" "}
              <span className="text-[14px] text-dim">
                {b.rate.hits} of {b.rate.calls}
              </span>
            </dd>
          </div>
          <div aria-hidden className="relative mt-2 h-3 bg-surface">
            <div
              className={cn("h-full", b.ours ? "bg-signal" : "bg-[#8c8c88]")}
              style={{ width: `${percent(b.rate)}%` }}
            />
            <div className="absolute -inset-y-1 left-1/2 w-px bg-ink" />
          </div>
        </div>
      ))}
    </dl>
  );
}

/**
 * The readings written down in advance. This starts empty and fills by itself,
 * so it says plainly how little there is so far.
 */
function SavedSection({ saved }: { saved: SavedRecord }) {
  const { loud, quietPrice, afterBigMove } = saved.record;
  const settled = loud.calls + quietPrice.calls + afterBigMove.calls > 0;
  return (
    <section>
      <H2>Saved before the move</H2>
      <p className="mt-3 max-w-[66ch] text-dim">
        {saved.since === null
          ? "Everything above is worked out after the fact. From now on each day’s readings are also saved here, before the move they’re judged on, and never changed. The first ones aren’t in yet."
          : `Everything above is worked out after the fact. These ${saved.readings.toLocaleString("en-US")} readings, from ${longDate(saved.since)} on, were each saved before the move they’re judged on and never changed.${settled ? "" : " None has been judged yet."}`}
      </p>
      {settled && (
        <>
          <RecordBars record={saved.record} />
          <p className="mt-5 max-w-[66ch] text-dim">{verdictLine(saved.record)}.</p>
        </>
      )}
    </section>
  );
}

function TrackRecordSection({ record, span }: { record: TrackRecord; span: { from: string; to: string } }) {
  return (
    <section id="record" className="scroll-mt-6">
      <H2>{verdictLine(record)}</H2>
      <p className="mt-3 max-w-[66ch] text-dim">
        How often the price then moved more than usual, up or down, for readings from {longDate(span.from)} to{" "}
        {longDate(span.to)}, each scored using only what was known that day. About half of all days do, so a result near
        50% tells you nothing.
      </p>
      <RecordBars record={record} />
      {record.loud.calls > 0 && (
        <p className="mt-5 max-w-[66ch] text-dim">
          After a call the price rose {record.rose} times out of {record.loud.calls}, so loud doesn’t mean up.
        </p>
      )}
    </section>
  );
}

/** Says only what the comparison supports. */
function verdictLine({ loud, against }: TrackRecord): string {
  switch (against.quietPrice) {
    case "too-few":
      return loud.calls < MIN_CALLS
        ? `Too few calls to judge yet: ${loud.calls} so far`
        : "Too little to compare with yet";
    case "better":
      return against.afterBigMove === "better"
        ? "So far, attention adds something the price doesn’t show"
        : "Attention adds something, but no more than watching the price";
    case "worse":
      return "So far, these calls do worse than ignoring attention";
    case "unclear":
      return "So far, attention adds nothing we can measure";
  }
}

function Calls({ calls, names }: { calls: ScoredDay[]; names: Map<string, string> }) {
  const counts = { moved: 0, still: 0, open: 0 };
  for (const c of calls) counts[callState(c)]++;
  return (
    <section id="calls" className="mt-16 scroll-mt-6">
      <H2>Every call, right and wrong</H2>
      <div className="grid gap-x-14 xl:grid-cols-2">
        <CallDots months={callsByMonth(calls)} names={Object.fromEntries(names)} counts={counts} />
        <div className="mt-7">
          <h3 className="text-[20px] font-semibold">The latest {Math.min(RECENT_CALLS, calls.length)}</h3>
          <table className="mt-2 w-full">
            <thead className="text-[14px] text-dim">
              <tr>
                <th className="py-2.5 text-left font-normal">Call</th>
                <th className={HEAD}>Then moved</th>
                <th className={HEAD}>Result</th>
              </tr>
            </thead>
            <tbody>
              {calls.slice(0, RECENT_CALLS).map((c) => (
                <tr key={`${c.symbol}-${c.date}`} className={ROW}>
                  <th scope="row" className="py-3 text-left font-normal">
                    <div className="text-[17px] font-semibold">{names.get(c.symbol)}</div>
                    <div className="text-[14px] text-dim">
                      {longDate(c.date)}, views {times(c.views / c.usualViews)} usual
                    </div>
                  </th>
                  <td className={CELL}>
                    {c.outcome ? (
                      <>
                        <div className="font-semibold">{signed(c.outcome.change * 100, 1, "%")}</div>
                        <div className="text-[14px] text-dim">usual {(c.usualMove * 100).toFixed(1)}%</div>
                      </>
                    ) : (
                      <span className="text-dim">Not yet</span>
                    )}
                  </td>
                  <td className={CELL}>
                    {c.outcome === null ? (
                      <span className="text-dim">Open</span>
                    ) : c.outcome.moved ? (
                      <span className="font-semibold">Moved</span>
                    ) : (
                      <span className="text-dim">Didn’t move</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

const SOURCE = "underline decoration-line underline-offset-4 transition-colors hover:text-ink";

function Method({ calls, names }: { calls: ScoredDay[]; names: Map<string, string> }) {
  const example = calls.find((c) => c.outcome !== null);
  return (
    <section id="method" className="mt-16 scroll-mt-6">
      <H2>How a call works</H2>
      {example?.outcome && (
        <>
          <p className="mt-3 max-w-[66ch] text-dim">Our latest settled call, on {names.get(example.symbol)}.</p>
          <WorkedCall call={example} outcome={example.outcome} />
        </>
      )}
      <div className="mt-9 grid max-w-[1100px] gap-x-10 gap-y-3 text-[15px] text-dim md:grid-cols-2">
        <p>
          Attention is{" "}
          <a href="https://pageviews.wmcloud.org/" target="_blank" rel="noreferrer" className={SOURCE}>
            Wikipedia page views
          </a>{" "}
          against the same weekday over the four weeks before. Price is the day’s move on{" "}
          <a href="https://www.kraken.com/" target="_blank" rel="noreferrer" className={SOURCE}>
            Kraken
          </a>{" "}
          against the 28 trading days before. Both are scored so that 0 is a usual day, and the gap is attention minus
          price.
        </p>
        <p>
          It’s a call when attention scores at least 1 and the price moved no more than usual. Stocks use the price of
          Kraken’s stock tokens, on weekdays only. These ten assets often move together, so read the record as an early
          test and not as proof.
        </p>
      </div>
    </section>
  );
}
