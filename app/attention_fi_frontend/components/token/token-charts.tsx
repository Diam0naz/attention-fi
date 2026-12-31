"use client";

import Link from "next/link";
import { Bar, BarChart, Label, PolarAngleAxis, PolarRadiusAxis, RadialBar, RadialBarChart, ReferenceLine, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { movement } from "@/lib/mindshare-history";
import { useMindshareHistory } from "@/lib/use-mindshare-history";
import { dayLabel, useDailyActivity } from "@/lib/use-daily-activity";
import type { GraduationOutlook } from "@/lib/solana/venue";
import { signed } from "@/lib/format";

/** Three small charts that answer: how far, who's buying, and who's losing out. */
export function TokenCharts({
  handle,
  mint,
  launched,
  loaded,
  graduated,
  outlook,
}: {
  handle: string;
  mint: string;
  launched: boolean;
  /** False until the curve has been looked up once. */
  loaded: boolean;
  graduated: boolean;
  outlook: GraduationOutlook | null;
}) {
  return (
    <div className="grid gap-x-8 gap-y-11 md:grid-cols-3">
      <Graduation launched={launched} loaded={loaded} graduated={graduated} outlook={outlook} />
      <Flow mint={mint} />
      <Rivals handle={handle} />
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[18px] font-semibold">{title}</h2>
      <p className="mt-1 mb-3.5 text-[14px] text-dim md:min-h-[42px]">{note}</p>
      {children}
    </section>
  );
}

const ROAD = { progress: { label: "Raised", color: "var(--signal)" } } satisfies ChartConfig;

function Graduation({
  launched,
  loaded,
  graduated,
  outlook,
}: {
  launched: boolean;
  loaded: boolean;
  graduated: boolean;
  outlook: GraduationOutlook | null;
}) {
  if (!graduated && !outlook) {
    const note = !launched
      ? "It starts once a token for this account is launched."
      : loaded
        ? "This token's bonding curve can't be read right now."
        : "Reading the bonding curve…";
    return <Panel title="Road to graduation" note={note} />;
  }
  const pct = graduated ? 100 : Math.floor(outlook!.progress * 100);
  const goal = outlook?.thresholdSol ?? 85;
  return (
    <Panel
      title={graduated ? "Graduated" : "Road to graduation"}
      note={
        graduated
          ? "It trades on its own pool now. The bonding curve is closed for good."
          : outlook!.progress >= 1
            ? "The curve is full. It still has to be moved to its pool."
            : `${outlook!.remainingSol.toFixed(1)} more SOL of buying closes the curve and moves it to its own pool.`
      }
    >
      <ChartContainer config={ROAD} className="mx-auto aspect-square h-[170px]">
        <RadialBarChart
          accessibilityLayer
          data={[{ name: "progress", progress: pct }]}
          startAngle={90}
          endAngle={-270}
          innerRadius="78%"
          outerRadius="96%"
        >
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
          <RadialBar dataKey="progress" fill="var(--color-progress)" background isAnimationActive={false} />
          <PolarRadiusAxis tick={false} tickLine={false} axisLine={false}>
            <Label
              content={({ viewBox }) => {
                if (!viewBox || !("cx" in viewBox)) return null;
                const { cx, cy } = viewBox as { cx: number; cy: number };
                return (
                  <text x={cx} y={cy} textAnchor="middle">
                    <tspan x={cx} y={cy + 5} className="fill-ink text-[32px] font-semibold tracking-[-0.03em]">
                      {pct}%
                    </tspan>
                    <tspan x={cx} y={cy + 25} className="fill-dim text-[13px]">
                      of {goal.toFixed(0)} SOL
                    </tspan>
                  </text>
                );
              }}
            />
          </PolarRadiusAxis>
        </RadialBarChart>
      </ChartContainer>
    </Panel>
  );
}

const FLOW = {
  bought: { label: "Bought", color: "var(--ink)" },
  sold: { label: "Sold", color: "var(--noise)" },
} satisfies ChartConfig;

function Flow({ mint }: { mint: string }) {
  const { data, failed } = useDailyActivity(mint ? [mint] : [], 7);
  const title = "Buys and sells";

  if (!mint) return <Panel title={title} note="No token yet, so nothing has traded." />;
  if (failed) return <Panel title={title} note="Trades didn't load. This tries again in a minute." />;
  if (!data) return <Panel title={title} note="Reading this week's trades…" />;
  if (!data.indexed) {
    return <Panel title={title} note="Trade history isn't recorded on this deployment, so there's nothing to draw." />;
  }

  const byDay = new Map(data.rows.map((r) => [r.day, r]));
  const days = data.days.map((day) => ({
    day: dayLabel(day),
    bought: byDay.get(day)?.boughtSol ?? 0,
    // Drawn downwards, so a day's two bars share one baseline.
    sold: -(byDay.get(day)?.soldSol ?? 0),
  }));
  const net = days.reduce((sum, d) => sum + d.bought + d.sold, 0);
  const quiet = days.every((d) => d.bought === 0 && d.sold === 0);
  if (quiet) return <Panel title={title} note="Nobody has traded it in the last 7 days." />;

  return (
    <Panel
      title={title}
      note={
        net >= 0
          ? `Buyers put in ${net.toFixed(2)} SOL more than sellers took out this week.`
          : `Sellers took out ${(-net).toFixed(2)} SOL more than buyers put in this week.`
      }
    >
      <ChartContainer config={FLOW} className="aspect-auto h-[170px] w-full">
        <BarChart accessibilityLayer data={days} stackOffset="sign" barCategoryGap="14%" margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
          <XAxis dataKey="day" tickLine={false} axisLine={false} interval="preserveStartEnd" ticks={[days[0]!.day, days[days.length - 1]!.day]} />
          <ReferenceLine y={0} stroke="var(--line)" />
          <ChartTooltip
            cursor={{ fill: "var(--surface)" }}
            content={
              <ChartTooltipContent
                formatter={(value, name) => (
                  <span className="flex w-full justify-between gap-5">
                    <span className="text-dim">{FLOW[name as keyof typeof FLOW].label}</span>
                    <b className="font-semibold">{Math.abs(Number(value)).toFixed(2)} SOL</b>
                  </span>
                )}
              />
            }
          />
          <Bar dataKey="bought" stackId="flow" fill="var(--color-bought)" isAnimationActive={false} />
          <Bar dataKey="sold" stackId="flow" fill="var(--color-sold)" isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
    </Panel>
  );
}

function Rivals({ handle }: { handle: string }) {
  const { data, failed } = useMindshareHistory();
  if (!data) {
    return <Panel title="Who it's up against" note={failed ? "Attention readings didn't load." : "Reading attention…"} />;
  }
  const m = movement(data, handle);
  if (!m) {
    return <Panel title="Who it's up against" note="This fills in once a full day of readings is recorded." />;
  }
  const up = m.points >= 0;
  const largest = Math.max(...m.others.map((o) => Math.abs(o.points)), 0.01);
  const span = m.days === 1 ? "the last day" : `${m.days} days`;
  return (
    <Panel
      title={up ? "Who lost share meanwhile" : "Who gained share meanwhile"}
      note={`${handle} is ${up ? "up" : "down"} ${Math.abs(m.points).toFixed(2)} points in ${span}.`}
    >
      <ul className="grid gap-1.5 text-[14px]">
        {m.others.map((o) => (
          <li key={o.handle} className="grid grid-cols-[minmax(0,1fr)_84px_48px] items-center gap-2">
            <Link href={`/token/${o.handle}`} className="truncate hover:underline">
              {o.handle}
            </Link>
            <span className="block h-4.5">
              <span
                className={`block h-full ${o.points >= 0 ? "bg-signal" : "bg-[#8c8c88]"}`}
                style={{ width: `${Math.max(2, (Math.abs(o.points) / largest) * 100)}%` }}
              />
            </span>
            <span className={`text-right ${o.points >= 0 ? "text-signal" : "text-dim"}`}>{signed(o.points, 2)}</span>
          </li>
        ))}
      </ul>
      {m.others.length === 0 && <p className="text-[14px] text-dim">Nobody moved the other way.</p>}
    </Panel>
  );
}
