"use client";

// The share price with sales, net income, free cash flow and P/E drawn over it, to
// see whether the price is following the business. Each figure is the 12 months to
// that quarter's end. Net income and free cash flow share a scale so they can be
// compared; sales, P/E and the price each have their own, so only shapes compare.
import { useEffect, useRef, useState } from "react";
import { AreaSeries, createChart, CrosshairMode, LineSeries, LineStyle, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { Card } from "@/components/ui";
import { big, DASH, mult, px } from "@/lib/company-format";
import type { ChartPoint, CompanyChartData } from "@/lib/forecaster";

type Key = "sales" | "netIncome" | "freeCashFlow" | "pe";
const LINES: { key: Key; label: string; color: string; style: LineStyle; scale: string }[] = [
  { key: "sales", label: "Sales", color: "#3b82f6", style: LineStyle.Solid, scale: "sales" },
  { key: "netIncome", label: "Net income", color: "#16a34a", style: LineStyle.Solid, scale: "profit" },
  { key: "freeCashFlow", label: "Free cash flow", color: "#d97706", style: LineStyle.Dashed, scale: "profit" },
  { key: "pe", label: "P/E", color: "#db5c9b", style: LineStyle.Dotted, scale: "pe" },
];
const RANGES = [1, 3, 5, 10];
const STORE = "companyChartLines";
const ALL: Key[] = LINES.map((l) => l.key);

const at = (day: string) => (Date.parse(`${day}T00:00:00Z`) / 1000) as UTCTimestamp;
const dayText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The newest point on or before a day: what was the latest figure then. */
function asOf(points: ChartPoint[], day: string): number | null {
  let v: number | null = null;
  for (const p of points) {
    if (p.day > day) break;
    v = p.value;
  }
  return v;
}

export function CompanyChart({ data, priceCurrency, reportCurrency }: { data: CompanyChartData; priceCurrency: string; reportCurrency: string }) {
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<Partial<Record<Key, ISeriesApi<"Line">>>>({});
  const [on, setOn] = useState<Key[]>(ALL);
  const [years, setYears] = useState(5);
  const [hover, setHover] = useState<string | null>(null);

  const days = [...data.price, ...LINES.flatMap((l) => data[l.key])].map((p) => p.day).sort();
  const first = days[0];
  const last = days[days.length - 1];

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(STORE) ?? "null");
        if (Array.isArray(saved)) setOn(ALL.filter((k) => saved.includes(k)));
      } catch {
        // keep the default
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!box.current) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: "#8b97ad" },
      grid: { vertLines: { visible: false }, horzLines: { color: "#232c3f" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: { borderColor: "#232c3f", timeVisible: false },
      crosshair: { mode: CrosshairMode.Normal, horzLine: { visible: false, labelVisible: false } },
      // Leave up-and-down swipes to the page on a phone.
      handleScroll: { vertTouchDrag: false },
    });
    const price = chart.addSeries(AreaSeries, {
      lineColor: "#e5e7eb",
      lineWidth: 2,
      topColor: "rgba(229,231,235,0.16)",
      bottomColor: "rgba(229,231,235,0)",
      priceLineVisible: false,
    });
    price.setData(data.price.map((p) => ({ time: at(p.day), value: p.value })));
    const made: Partial<Record<Key, ISeriesApi<"Line">>> = {};
    for (const l of LINES) {
      const s = chart.addSeries(LineSeries, {
        color: l.color,
        lineStyle: l.style,
        lineWidth: 2,
        priceScaleId: l.scale,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      s.setData(data[l.key].map((p) => ({ time: at(p.day), value: p.value })));
      s.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.06 } });
      made[l.key] = s;
    }
    chart.subscribeCrosshairMove((e) => setHover(typeof e.time === "number" ? new Date(e.time * 1000).toISOString().slice(0, 10) : null));
    chartRef.current = chart;
    seriesRef.current = made;
    return () => {
      chartRef.current = null;
      seriesRef.current = {};
      chart.remove();
    };
  }, [data]);

  useEffect(() => {
    for (const l of LINES) seriesRef.current[l.key]?.applyOptions({ visible: on.includes(l.key) });
  }, [on, data]);

  useEffect(() => {
    if (!first || !last) return;
    const from = new Date(`${last}T00:00:00Z`);
    from.setUTCFullYear(from.getUTCFullYear() - years);
    const start = from.toISOString().slice(0, 10);
    chartRef.current?.timeScale().setVisibleRange({ from: at(start < first ? first : start), to: at(last) });
  }, [years, first, last, data]);

  if (!last) return null;
  const day = hover ?? last;
  const toggle = (k: Key) => {
    const next = on.includes(k) ? on.filter((x) => x !== k) : [...on, k];
    setOn(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      // private browsing: the choice just isn't remembered
    }
  };

  return (
    <Card className="px-3 py-3">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <div className="tabular text-sm font-semibold">
          {data.price.length ? px(asOf(data.price, day), priceCurrency) : DASH} <span className="text-[11px] font-normal text-muted">share price</span>
        </div>
        <div className="text-[11px] text-muted">{dayText(day)}</div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {LINES.map((l) => {
          const active = on.includes(l.key);
          const v = asOf(data[l.key], day);
          return (
            <button
              key={l.key}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(l.key)}
              className={`flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1.5 text-left text-[11px] ${active ? "bg-surface-2" : "opacity-45"}`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  aria-hidden
                  className="w-3.5 shrink-0 border-t-2"
                  style={{ borderColor: l.color, borderTopStyle: l.style === LineStyle.Solid ? "solid" : l.style === LineStyle.Dashed ? "dashed" : "dotted" }}
                />
                <span className="truncate text-muted">{l.label}</span>
              </span>
              <span className="tabular shrink-0 font-medium">{l.key === "pe" ? mult(v) : big(v, reportCurrency)}</span>
            </button>
          );
        })}
      </div>
      <div ref={box} className="mt-2 h-72 w-full" />
      <div className="mt-2 flex justify-center gap-1">
        {RANGES.map((y) => (
          <button
            key={y}
            type="button"
            aria-pressed={years === y}
            onClick={() => setYears(y)}
            className={`rounded-full px-3 py-1 text-[11px] font-medium ${years === y ? "bg-surface-2 text-text ring-1 ring-inset ring-border" : "text-muted"}`}
          >
            {y}Y
          </button>
        ))}
      </div>
      <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
        Tap a figure to show or hide its line. Sales, net income and cash flow are the 12 months to each quarter&apos;s end. Net income and free cash flow share a
        scale; the other lines each have their own, so compare their shapes, not their heights.
        {data.price.length === 0 && " No price history was found for this ticker."}
      </p>
    </Card>
  );
}
