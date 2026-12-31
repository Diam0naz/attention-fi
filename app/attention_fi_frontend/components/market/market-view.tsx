"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { Avatar } from "@/components/feed/avatar";
import { Footer } from "@/components/feed/footer";
import { MindshareDot, MindshareLegend } from "@/components/feed/mindshare-source";
import { LiveField } from "@/components/market/live-field";
import { Choice } from "@/components/ui/choice";
import { buttonVariants } from "@/components/ui/button";
import { VERTICALS, verticalSlug, type Vertical } from "@/lib/mock-data";
import { POINTS_PER_DAY, pointsOver, recorded, valueAt } from "@/lib/mindshare-history";
import { useMindshareHistory } from "@/lib/use-mindshare-history";
import { useTokenIndex, type IndexedToken } from "@/lib/token-index";
import { signed, usd } from "@/lib/format";
import { cn } from "@/lib/utils";

const SHOW = ["Everything", "Rising", "Near graduation", "New", "Verified"] as const;
type Show = (typeof SHOW)[number];

const COLUMNS = [
  { key: "share", label: "Share", cls: "" },
  { key: "day", label: "24h points", cls: "" },
  { key: "week", label: "7 days", cls: "max-lg:hidden" },
  { key: "cap", label: "Market cap", cls: "max-sm:hidden" },
  { key: "raised", label: "To graduation", cls: "max-md:hidden" },
] as const;
type SortKey = (typeof COLUMNS)[number]["key"];

interface Row extends IndexedToken {
  /** Points over a day and a week. Null when that much hasn't been recorded. */
  day: number | null;
  week: number | null;
  /** The last week of readings, for the small trail. */
  trail: number[];
}

/**
 * The market: who holds attention, then every account in a table.
 *
 * `/discover` and `/discover/<category>` are the same screen; the category in
 * the address is only the starting filter, so a shared link opens on it.
 */
export function MarketView({ vertical = "All" }: { vertical?: Vertical }) {
  const router = useRouter();
  const { tokens } = useTokenIndex();
  const { data: history } = useMindshareHistory();
  const [show, setShow] = useState<Show>("Everything");
  const [sort, setSort] = useState<SortKey>("share");
  const [query, setQuery] = useState("");

  const rows = useMemo<Row[]>(() => {
    const lines = new Map(history?.series.map((s) => [s.handle, s]));
    return tokens.map((t) => {
      const line = lines.get(t.handle.toLowerCase());
      const values = recorded(line);
      const last = values.length - 1;
      return {
        ...t,
        // The same readings the field above is drawn from, so one account never
        // shows two different shares on one screen.
        mindshare: values[last] ?? t.mindshare,
        mindshareSource: line?.source ?? t.mindshareSource,
        day: last >= POINTS_PER_DAY ? pointsOver(values, last, 1) : null,
        week: last >= 7 * POINTS_PER_DAY ? pointsOver(values, last, 7) : null,
        trail: values.slice(-7 * POINTS_PER_DAY),
      };
    });
  }, [tokens, history]);

  const list = useMemo(() => {
    // Handles are matched without their @ or spacing, so "gogo sensei" finds
    // @gogosensei: nobody types a handle the way the registry stores it.
    const q = query.trim().toLowerCase().replace(/^@/, "").replace(/\s+/g, "");
    const progress = (t: Row) => (t.live ? (t.graduated ? 1 : (t.raisedSol ?? 0) / (t.graduationSol || 1)) : -1);
    const by: Record<SortKey, (t: Row) => number> = {
      share: (t) => t.mindshare,
      day: (t) => t.day ?? -Infinity,
      week: (t) => t.week ?? -Infinity,
      cap: (t) => t.marketCap,
      raised: progress,
    };
    return rows
      .filter((t) => vertical === "All" || t.vertical === vertical)
      .filter(
        (t) => !q || t.handle.toLowerCase().includes(q) || t.name.toLowerCase().replace(/\s+/g, "").includes(q),
      )
      .filter((t) => {
        if (show === "Rising") return t.day !== null && t.day > (t.mindshare - t.day) * 0.1;
        if (show === "Near graduation") return t.live && !t.graduated && progress(t) >= 0.6;
        if (show === "New") return t.tier === "New";
        if (show === "Verified") return t.verified;
        return true;
      })
      .sort((a, b) => {
        const x = by[sort](a);
        const y = by[sort](b);
        return x === y ? b.mindshare - a.mindshare : y - x;
      });
  }, [rows, query, show, sort, vertical]);

  return (
    <main>
      <h1 className="sr-only">{vertical === "All" ? "Market" : `${vertical} market`}</h1>
      <LiveField vertical={vertical} className="h-[clamp(400px,56vh,620px)] lg:ml-6.5" controlsClassName="px-4 lg:px-6.5" />

      <div className="px-4 pb-10 lg:px-6.5">
        <div className="mt-9 flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Categories" className="flex flex-wrap gap-1">
            {VERTICALS.map((v) => (
              <Link
                key={v}
                scroll={false}
                href={v === "All" ? "/discover" : `/discover/${verticalSlug(v)}`}
                aria-current={v === vertical ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full px-4 text-[15px] transition-colors",
                  v === vertical ? "bg-ink font-semibold text-matte" : "text-dim hover:text-ink",
                )}
              >
                {v}
              </Link>
            ))}
          </nav>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search accounts"
            aria-label="Search accounts"
            className="min-h-[46px] w-full rounded-sm bg-surface px-3.5 placeholder:text-[#8f8f8b] sm:w-72"
          />
        </div>
        <Choice label="Show" options={SHOW} value={show} onChange={setShow} quiet className="mt-3 [&_button]:min-h-8.5 [&_button]:text-[14px]" />

        <table className="mt-3 w-full">
          <thead className="text-[14px] text-dim">
            <tr>
              <th className="py-2.5 text-left font-normal">Account</th>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  aria-sort={sort === c.key ? "descending" : "none"}
                  className={cn("py-2.5 pl-3 text-right font-normal sm:pl-6", c.cls)}
                >
                  <button
                    type="button"
                    onClick={() => setSort(c.key)}
                    className={cn("transition-colors hover:text-ink", sort === c.key && "font-semibold text-ink")}
                  >
                    {c.label}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr
                key={t.handle}
                onClick={() => router.push(`/token/${t.handle}`)}
                className="cursor-pointer border-t border-[#1c1c1c] transition-colors hover:bg-surface"
              >
                <td className="max-w-0 min-w-0 py-3 sm:w-2/5 sm:max-w-none">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar handle={t.handle} image={t.image} className="size-8 sm:size-9" />
                    <div className="min-w-0">
                      <Link
                        href={`/token/${t.handle}`}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1.5 text-[17px] font-semibold"
                      >
                        <span className="truncate">{t.handle}</span>
                        {t.verified && <BadgeCheck aria-label="Verified owner" className="size-4 shrink-0" />}
                      </Link>
                      <div className="truncate text-[14px] text-dim">
                        {t.name}, {t.vertical}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="py-3 pl-3 text-right font-semibold whitespace-nowrap sm:pl-6">
                  <MindshareDot source={t.mindshareSource} className="mr-2" />
                  {t.mindshare.toFixed(2)}%
                </td>
                <td
                  className={cn(
                    "py-3 pl-3 text-right whitespace-nowrap sm:pl-6",
                    t.day === null ? "text-dim" : t.day < 0 ? "text-noise" : "text-signal",
                  )}
                >
                  {t.day === null ? "No data yet" : signed(t.day, 2)}
                </td>
                <td className="py-3 pl-6 max-lg:hidden">
                  <Trail values={t.trail} falling={(t.week ?? 0) < 0} />
                </td>
                <td className="py-3 pl-6 text-right whitespace-nowrap max-sm:hidden">
                  <span className={t.live ? "" : "text-dim"}>{t.launched && !t.live ? "No data yet" : usd(t.marketCap)}</span>
                </td>
                <td className="py-3 pl-6 text-right whitespace-nowrap max-md:hidden">
                  <Graduation t={t} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && (
          <div className="border-t border-[#1c1c1c] py-9">
            <p className="text-dim">Nothing matches. Try another category or a shorter search.</p>
            <Link href="/launch" className={cn(buttonVariants({ size: "sm" }), "mt-4")}>
              Launch a token
            </Link>
          </div>
        )}
        <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[14px] text-dim">
          <MindshareLegend />
          <span>Market caps in grey are examples for accounts with no token yet.</span>
        </p>
      </div>
      <Footer />
    </main>
  );
}

function Trail({ values, falling }: { values: number[]; falling: boolean }) {
  if (values.length < 2) return null;
  const points = Array.from({ length: 24 }, (_, i) => valueAt(values, (i / 23) * (values.length - 1)));
  const min = Math.min(...points);
  const range = Math.max(...points) - min || 1;
  return (
    <svg width={96} height={26} viewBox="0 0 96 26" aria-hidden className="ml-auto block">
      <path
        d={`M0 26${points.map((v, i) => `L${((i / 23) * 96).toFixed(1)} ${(23 - ((v - min) / range) * 20).toFixed(1)}`).join("")}V26Z`}
        fill={falling ? "#5a5a57" : "#00ff85"}
      />
    </svg>
  );
}

function Graduation({ t }: { t: IndexedToken }) {
  if (!t.live) return <span className="text-dim">{t.launched ? "No data yet" : "Not launched"}</span>;
  if (t.graduated) return <>Graduated</>;
  const raised = t.raisedSol ?? 0;
  const goal = t.graduationSol || 85;
  return (
    <span className="inline-flex items-center gap-2.5">
      {raised.toFixed(1)} SOL
      <span className="h-1.5 w-20 bg-raised">
        <span className="block h-full bg-ink" style={{ width: `${Math.min(100, (raised / goal) * 100)}%` }} />
      </span>
    </span>
  );
}
