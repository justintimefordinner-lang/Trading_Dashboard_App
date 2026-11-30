// Two years of daily OHLC for one ticker: from Sensa Market when a sign-in exists,
// otherwise (or when Sensa has nothing for the symbol) from Yahoo Finance's public
// chart endpoint. Shared by Chart a Ticker and the signal alerts scan.
//
// Sensa's bars come as text only, and the server cuts text at 60,000 characters;
// two years of a busy ticker runs close to that, so each year is asked for alone.
//
// Server-only (network).
import type { Bars } from "./chart-indicators";
import { fetchYahooBars } from "./yahoo-bars";
import { openSensa, type Row, type SensaMcp } from "./sensa-mcp";

export type PriceBars = { bars: Bars; companyName?: string; spotPrice: number | null; source: "sensa" | "yahoo" } | { error: string };

const DAY_MS = 86_400_000;
const SENSA_WAIT_MS = 12_000;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const price = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const nyDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

function rowsOf(data: Row): Row[] {
  const inner = data.data;
  return Array.isArray(inner) ? (inner as Row[]).filter((r) => r && typeof r === "object") : [];
}

async function sensaBars(mcp: SensaMcp, symbol: string): Promise<{ bars: Bars; companyName?: string; spotPrice: number | null } | null> {
  const now = new Date();
  const mid = new Date(now.getTime() - 365 * DAY_MS);
  const start = new Date(now.getTime() - 2 * 365 * DAY_MS - 5 * DAY_MS);
  const [older, newer, quote] = await Promise.all([
    mcp.call("get_price_bars", { ticker: symbol, from: isoDay(start), to: isoDay(mid), timespan: "day" }),
    mcp.call("get_price_bars", { ticker: symbol, from: isoDay(new Date(mid.getTime() + DAY_MS)), to: "today", timespan: "day" }),
    mcp.call("get_live_quotes", { symbols: [symbol] }).catch(() => null),
  ]);

  const seen = new Set<string>();
  const dates: string[] = [];
  const open: number[] = [];
  const high: number[] = [];
  const low: number[] = [];
  const close: number[] = [];
  const rows = [...rowsOf(older.data), ...rowsOf(newer.data)].sort((a, b) => Number(a.t) - Number(b.t));
  for (const r of rows) {
    const o = price(r.o), h = price(r.h), l = price(r.l), c = price(r.c);
    const t = typeof r.t === "number" ? r.t : NaN;
    if (o == null || h == null || l == null || c == null || !Number.isFinite(t)) continue;
    const day = nyDay.format(new Date(t));
    if (seen.has(day)) continue;
    seen.add(day);
    dates.push(day);
    open.push(o);
    high.push(h);
    low.push(l);
    close.push(c);
  }
  if (close.length < 30) return null;

  const quotes = quote && quote.data.quotes && typeof quote.data.quotes === "object" ? (quote.data.quotes as Row).quote : null;
  const q = (Array.isArray(quotes) ? (quotes[0] as Row | undefined) : (quotes as Row | null)) ?? null;
  const name = q && typeof q.description === "string" && q.description ? q.description : undefined;
  return { bars: { dates, open, high, low, close }, companyName: name, spotPrice: price(q?.last) ?? close[close.length - 1] };
}

function within<T>(run: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([run.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/** Open a Sensa connection for a page request, giving up quickly. Null when not
 *  signed in or the server is slow. */
export function openSensaQuick(): Promise<SensaMcp | null> {
  return within(openSensa(), 6_000);
}

/** Bars for one ticker. Pass an open connection to share it across calls; pass
 *  null to skip Sensa. */
export async function fetchBars(symbol: string, mcp?: SensaMcp | null): Promise<PriceBars> {
  // Crypto pairs and Yahoo-style symbols (BTC-USD) are not on Sensa's US feed.
  if (!symbol.includes("-")) {
    const conn = mcp === undefined ? await openSensaQuick() : mcp;
    if (conn) {
      const got = await within(sensaBars(conn, symbol), SENSA_WAIT_MS);
      if (got) return { ...got, source: "sensa" };
    }
  }
  const y = await fetchYahooBars(symbol);
  return "error" in y ? y : { ...y, source: "yahoo" };
}
