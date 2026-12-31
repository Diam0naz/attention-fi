import "server-only";
// Saved scoreboard readings (Neon serverless). One row per asset and day. The
// first write wins and the reading is never updated: only its outcome is added,
// once, when the judged day has finished. Without a DATABASE_URL nothing is
// saved and the page leaves the saved record out.

import { neon } from "@neondatabase/serverless";
import type { Outcome, ScoredDay, Verdict } from "@/lib/scoreboard";
import { RULE, savable, settle } from "@/lib/scoreboard-log";

let client: ReturnType<typeof neon> | null = null;

export function scoreboardDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL ?? process.env.POSTGRES_URL);
}

function sql(strings: TemplateStringsArray, ...values: unknown[]) {
  if (!client) {
    const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
    if (!url) throw new Error("scoreboard-db: DATABASE_URL / POSTGRES_URL not set");
    client = neon(url);
  }
  return client(strings, ...values);
}

let schemaReady: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await sql`
      create table if not exists scoreboard_readings (
        rule text not null,
        symbol text not null,
        day text not null,
        attention double precision not null,
        move double precision not null,
        gap double precision not null,
        verdict text not null,
        views double precision not null,
        usual_views double precision not null,
        change double precision not null,
        usual_move double precision not null,
        saved_at timestamptz not null default now(),
        outcome_day text,
        outcome_change double precision,
        outcome_moved boolean,
        settled_at timestamptz,
        primary key (rule, symbol, day)
      )`;
  })().catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

interface Row {
  symbol: string;
  day: string;
  attention: number;
  move: number;
  gap: number;
  verdict: Verdict;
  views: number;
  usual_views: number;
  change: number;
  usual_move: number;
  outcome_day: string | null;
  outcome_change: number | null;
  outcome_moved: boolean | null;
}

const fromRow = (r: Row): ScoredDay => ({
  symbol: r.symbol,
  date: r.day,
  attention: r.attention,
  move: r.move,
  gap: r.gap,
  verdict: r.verdict,
  views: r.views,
  usualViews: r.usual_views,
  change: r.change,
  usualMove: r.usual_move,
  outcome:
    r.outcome_day !== null && r.outcome_change !== null && r.outcome_moved !== null
      ? { date: r.outcome_day, change: r.outcome_change, moved: r.outcome_moved }
      : null,
});

/** Every saved reading made by the current rule, oldest first. */
export async function savedReadings(): Promise<ScoredDay[]> {
  await ensureSchema();
  const rows = (await sql`
    select symbol, day, attention, move, gap, verdict, views, usual_views, change, usual_move,
      outcome_day, outcome_change, outcome_moved
    from scoreboard_readings
    where rule = ${RULE}
    order by day, symbol`) as Row[];
  return rows.map(fromRow);
}

async function save(d: ScoredDay): Promise<boolean> {
  // The database's own clock has the last word on whether it's still in time.
  const rows = (await sql`
    insert into scoreboard_readings
      (rule, symbol, day, attention, move, gap, verdict, views, usual_views, change, usual_move)
    select ${RULE}, ${d.symbol}, ${d.date}, ${d.attention}::float8, ${d.move}::float8, ${d.gap}::float8,
      ${d.verdict}, ${d.views}::float8, ${d.usualViews}::float8, ${d.change}::float8, ${d.usualMove}::float8
    where now() < ((${d.date}::date + 2)::timestamp at time zone 'UTC')
    on conflict (rule, symbol, day) do nothing
    returning symbol`) as { symbol: string }[];
  return rows.length > 0;
}

async function addOutcome(d: ScoredDay, o: Outcome): Promise<boolean> {
  const rows = (await sql`
    update scoreboard_readings
    set outcome_day = ${o.date}, outcome_change = ${o.change}::float8, outcome_moved = ${o.moved}, settled_at = now()
    where rule = ${RULE} and symbol = ${d.symbol} and day = ${d.date} and outcome_day is null
    returning symbol`) as { symbol: string }[];
  return rows.length > 0;
}

export interface LogRun {
  saved: number;
  settled: number;
}

/** Saves what can still be saved and settles what has finished. Safe to repeat. */
export async function logReadings(days: readonly ScoredDay[], now = new Date()): Promise<LogRun> {
  const before = await savedReadings();
  const have = new Set(before.map((d) => `${d.symbol} ${d.date}`));
  let saved = 0;
  let settled = 0;
  for (const d of savable(days, now)) {
    if (!have.has(`${d.symbol} ${d.date}`) && (await save(d))) saved++;
  }
  for (const d of before) {
    if (d.outcome) continue;
    const outcome = settle(d, days);
    if (outcome && (await addOutcome(d, outcome))) settled++;
  }
  return { saved, settled };
}
