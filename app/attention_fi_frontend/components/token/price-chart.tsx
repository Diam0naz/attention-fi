"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  AreaSeries,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type CandlestickData,
  type HistogramData,
  type LineData,
  type UTCTimestamp,
} from "lightweight-charts";
import { Maximize2, Minus, Plus } from "lucide-react";
import { Choice } from "@/components/ui/choice";
import { shareOverTime } from "@/lib/mindshare-history";
import { usd } from "@/lib/format";
import { useMindshareHistory } from "@/lib/use-mindshare-history";
import { cn } from "@/lib/utils";
import { getChartSeries, type Candle, type Volume } from "@/lib/mock-data";
import { solUsd } from "@/lib/solana/sol-usd";

// Fixed total supply (whole tokens) — real snapshots store SOL/token, so
// price → market-cap-USD via price × supply × SOL/USD keeps the real series on
// the same scale the chart (and the header market cap) already use.
const TOTAL_SUPPLY_WHOLE = 1_000_000_000;

interface ApiCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const INK = "#f5f5f2";
const LOSS = "#ff5470";
const SIGNAL = "#00ff85";
const DIM = "#a3a39f";
const VOLUME = "#2a2a2a";

/** Convert real SOL-priced OHLCV candles to the market-cap-USD chart series. */
function toSeries(rows: ApiCandle[]): { candles: Candle[]; volumes: Volume[] } {
  const rate = solUsd();
  const k = TOTAL_SUPPLY_WHOLE * rate;
  const candles = rows.map((c) => ({
    time: c.time,
    open: c.open * k,
    high: c.high * k,
    low: c.low * k,
    close: c.close * k,
  }));
  const volumes = rows.map((c) => ({ time: c.time, value: c.volume * rate, color: VOLUME }));
  return { candles, volumes };
}

const TIMEFRAMES = [
  { value: "60", label: "1m" },
  { value: "300", label: "5m" },
  { value: "900", label: "15m" },
  { value: "3600", label: "1h" },
  { value: "14400", label: "4h" },
  { value: "86400", label: "1d" },
] as const;
type Timeframe = (typeof TIMEFRAMES)[number]["value"];

const KINDS = [
  { value: "candles", label: "Candles" },
  { value: "line", label: "Line" },
] as const;

/** Simple moving average; leading values are null until the period fills. */
function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= period) sum -= values[i - period]!;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

interface Readout extends Candle {
  volume: number;
  share: number | null;
}

/**
 * Price with attention underneath, on one time axis. Green belongs to
 * attention, so candles are white when they close up and red when they close
 * down.
 */
export function PriceChart({
  handle,
  marketCap,
  mint,
}: {
  handle: string;
  marketCap: number;
  mint?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const [tf, setTf] = useState<Timeframe>("3600");
  const tfSec = Number(tf);
  const [type, setType] = useState<"candles" | "line">("candles");
  const [show, setShow] = useState({ attention: true, volume: true, averages: false });
  const [readout, setReadout] = useState<Readout | null>(null);
  // What the price-history store answered, and for which token and timeframe,
  // so switching never draws one token's candles under another's name.
  const [loaded, setLoaded] = useState<{ key: string; series: { candles: Candle[]; volumes: Volume[] } | null } | null>(
    null,
  );
  const key = `${mint ?? ""}:${tfSec}`;

  useEffect(() => {
    if (!mint) return;
    let cancelled = false;
    void (async () => {
      const now = Math.floor(Date.now() / 1000);
      const from = now - tfSec * 240;
      let series: { candles: Candle[]; volumes: Volume[] } | null = null;
      try {
        const r = await fetch(`/api/market/candles?mint=${mint}&tf=${tfSec}&from=${from}&to=${now}`);
        const j = (r.ok ? await r.json() : { candles: [] }) as { candles?: ApiCandle[] };
        if ((j.candles ?? []).length >= 2) series = toSeries(j.candles!);
      } catch {
        // Left null: the panel below says there is no history to draw.
      }
      if (!cancelled) setLoaded({ key: `${mint}:${tfSec}`, series });
    })();
    return () => {
      cancelled = true;
    };
  }, [mint, tfSec]);

  // An account with no token has nothing to chart, so it gets an example,
  // labelled as one. A real token never does: invented candles under a live
  // price would be read as its history.
  const example = useMemo(
    () => (mint ? null : getChartSeries(handle, marketCap, tfSec)),
    [mint, handle, marketCap, tfSec],
  );
  const settled = loaded?.key === key;
  const series = mint ? (settled ? loaded.series : null) : example;

  const { data: history } = useMindshareHistory();
  const attention = useMemo(() => shareOverTime(history, handle), [history, handle]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !series) return;
    const { candles, volumes } = series;

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: DIM,
        // Canvas text can't use a CSS variable, so pass the resolved family.
        fontFamily: getComputedStyle(el).fontFamily,
        fontSize: 13,
        attributionLogo: false,
        panes: { separatorColor: "#0a0a0a", enableResize: false },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: "#1f1f1f" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: tfSec < 86_400, secondsVisible: false },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: DIM, labelBackgroundColor: "#303030" },
        horzLine: { color: DIM, labelBackgroundColor: "#303030" },
      },
      // The page keeps scrolling when the pointer is over the chart; zoom is the
      // buttons or a pinch.
      handleScale: { mouseWheel: false, axisPressedMouseMove: true, pinch: true },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    chartRef.current = chart;

    const times = candles.map((c) => c.time as UTCTimestamp);
    // Set per series, not for the whole chart: the attention pane is in percent.
    const dollars = { type: "custom" as const, formatter: (v: number) => usd(v), minMove: 0.01 };

    if (show.volume) {
      const vol = chart.addSeries(HistogramSeries, {
        priceScaleId: "",
        color: VOLUME,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      vol.setData(volumes.map((v): HistogramData => ({ time: v.time as UTCTimestamp, value: v.value })));
    }

    if (type === "candles") {
      const s = chart.addSeries(CandlestickSeries, {
        upColor: INK,
        downColor: LOSS,
        wickUpColor: INK,
        wickDownColor: LOSS,
        borderVisible: false,
        priceLineColor: DIM,
        priceFormat: dollars,
      });
      s.setData(
        candles.map(
          (c): CandlestickData => ({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }),
        ),
      );
    } else {
      const s = chart.addSeries(LineSeries, { color: INK, lineWidth: 2, priceLineColor: DIM, priceFormat: dollars });
      s.setData(candles.map((c): LineData => ({ time: c.time as UTCTimestamp, value: c.close })));
    }

    if (show.averages) {
      const closes = candles.map((c) => c.close);
      for (const [period, color] of [
        [7, "#cfcfca"],
        [25, "#7c7c78"],
      ] as const) {
        const line = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          priceFormat: dollars,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        line.setData(
          sma(closes, period).flatMap((v, i): LineData[] => (v === null ? [] : [{ time: times[i]!, value: v }])),
        );
      }
    }

    if (show.attention && attention) {
      const area = chart.addSeries(
        AreaSeries,
        {
          lineColor: SIGNAL,
          topColor: SIGNAL,
          bottomColor: SIGNAL,
          lineWidth: 1,
          priceLineVisible: false,
          priceFormat: { type: "custom", formatter: (v: number) => `${v.toFixed(2)}%`, minMove: 0.01 },
          // From zero, so the height of the green is the size of the share.
          autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
            const info = original();
            return info?.priceRange
              ? { ...info, priceRange: { minValue: 0, maxValue: info.priceRange.maxValue * 1.1 } }
              : info;
          },
        },
        1,
      );
      area.setData(
        times.flatMap((time): LineData[] => {
          const v = attention(time as number);
          return v === null ? [] : [{ time, value: v }];
        }),
      );
      area.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0 } });
      const [price, share] = chart.panes();
      price?.setStretchFactor(3);
      share?.setStretchFactor(1);
    }

    const read = (i: number) => {
      const c = candles[i];
      if (c) setReadout({ ...c, volume: volumes[i]?.value ?? 0, share: attention?.(c.time) ?? null });
    };
    read(candles.length - 1);
    chart.subscribeCrosshairMove((param) => {
      const i = param.time ? times.indexOf(param.time as UTCTimestamp) : -1;
      read(i < 0 ? candles.length - 1 : i);
    });

    chart.timeScale().fitContent();
    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [series, attention, type, show, tfSec]);

  function zoom(factor: number) {
    const ts = chartRef.current?.timeScale();
    if (!ts) return;
    const current = ts.options().barSpacing ?? 6;
    ts.applyOptions({ barSpacing: Math.min(60, Math.max(1.5, current * factor)) });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <Choice label="Candle length" options={TIMEFRAMES} value={tf} onChange={setTf} className="-ml-1 [&_button]:px-3" />
        <Choice label="Chart type" options={KINDS} value={type} onChange={setType} className="[&_button]:px-3" />
        <div className="flex flex-wrap gap-4 text-[15px]">
          <Toggle on={show.attention} onClick={() => setShow((s) => ({ ...s, attention: !s.attention }))}>
            Attention
          </Toggle>
          <Toggle on={show.volume} onClick={() => setShow((s) => ({ ...s, volume: !s.volume }))}>
            Volume
          </Toggle>
          <Toggle on={show.averages} onClick={() => setShow((s) => ({ ...s, averages: !s.averages }))}>
            Averages
          </Toggle>
        </div>
      </div>

      {series ? (
        <>
          <div className="mt-1.5 flex items-start gap-4">
          <div className="flex min-h-10 flex-wrap content-center items-center gap-x-4 text-[14px] text-dim">
            {!mint && <span className="text-ink">Example prices. This account has no token yet.</span>}
            {readout && (
              <>
                {(
                  [
                    ["Open", readout.open],
                    ["High", readout.high],
                    ["Low", readout.low],
                    ["Close", readout.close],
                    ["Volume", readout.volume],
                  ] as const
                ).map(([k, v]) => (
                  <span key={k}>
                    {k}{" "}
                    <b className={cn("font-semibold", k === "Close" && readout.close < readout.open ? "text-noise" : "text-ink")}>
                      {usd(v)}
                    </b>
                  </span>
                ))}
                {readout.share !== null && (
                  <span className="text-signal">
                    Attention <b className="font-semibold">{readout.share.toFixed(2)}%</b>
                  </span>
                )}
              </>
            )}
          </div>
        <div className="ml-auto flex shrink-0 gap-1">
          <IconButton onClick={() => zoom(1 / 1.3)} label="Zoom out">
            <Minus className="size-4" />
          </IconButton>
          <IconButton onClick={() => zoom(1.3)} label="Zoom in">
            <Plus className="size-4" />
          </IconButton>
          <IconButton onClick={() => chartRef.current?.timeScale().fitContent()} label="Show everything">
            <Maximize2 className="size-4" />
          </IconButton>
        </div>
          </div>
          <div ref={ref} className="mt-1 h-[360px] w-full touch-pan-y sm:h-[430px]" />
        </>
      ) : (
        <div className="mt-3 grid h-[300px] place-items-center bg-surface px-5 text-center text-dim">
          {settled ? "No price history yet. Candles appear here once people trade it." : "Reading price history…"}
        </div>
      )}
    </div>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn("flex min-h-10 items-center gap-2 transition-colors", on ? "text-ink" : "text-dim hover:text-ink")}
    >
      <span aria-hidden className={cn("size-3.5 border-[1.5px]", on ? "border-ink bg-ink" : "border-dim")} />
      {children}
    </button>
  );
}

function IconButton({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid size-10 place-items-center rounded-full text-dim transition-colors hover:bg-raised hover:text-ink"
    >
      {children}
    </button>
  );
}
