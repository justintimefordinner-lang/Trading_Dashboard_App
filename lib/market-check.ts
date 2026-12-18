// Market check: a five-row "is the selloff over?" scorecard for the VIX card,
// after Theta Vega Works' "My 5 signals" (floor, breadth, fear gauge, junk
// bonds, 200-day average). Each row reads Good, Bad or Later; the same score
// three sessions back sits beside today's so a flip shows.
//
// Information only. The combined score has NOT been backtested, and earlier
// tests here found that holding back trades on signals like these cost return,
// so nothing in the app acts on it.
//
// Daily bars come from Yahoo's public chart endpoint (lib/yahoo-bars.ts),
// cached for 15 minutes; null on any failure so the card simply drops the
// section.
//
// Server-only (network).
import { fetchYahooBars } from "./yahoo-bars";

export type CheckState = "good" | "bad" | "later" | "mixed";

export interface CheckRow {
  key: "floor" | "breadth" | "vix" | "credit" | "ma200";
  name: string;
  state: CheckState;
  detail: string; // today's reading in plain words
  before: CheckState | null; // the same row three sessions ago
}

export interface MarketCheck {
  asof: string; // SPY's latest bar date
  beforeDate: string | null; // the comparison session
  rows: CheckRow[];
  summary: string; // "4 good · 1 later"
  beforeSummary: string | null;
}

// The 11 Select Sector SPDRs stand in for "share of S&P stocks up": per-stock
// breadth needs data the app does not have.
const SECTORS = ["XLK", "XLF", "XLV", "XLY", "XLP", "XLE", "XLI", "XLB", "XLU", "XLRE", "XLC"];
const LOOKBACK = 3; // sessions back for the comparison
const FLOOR_WINDOW = 63; // ~3 months: the selloff's closing low
const FLOOR_CLEAR = 0.02; // 2% above the low counts as holding
const CACHE_MS = 15 * 60_000;

type Series = { dates: string[]; close: number[]; adj: number[] };
let cache: { at: number; value: MarketCheck | null } | null = null;

async function series(symbol: string): Promise<Series | null> {
  try {
    const r = await fetchYahooBars(symbol);
    return "bars" in r ? { dates: r.bars.dates, close: r.bars.close, adj: r.adjClose } : null;
  } catch {
    return null;
  }
}

function sma(xs: number[], end: number, n: number): number | null {
  if (end + 1 < n) return null;
  let s = 0;
  for (let i = end - n + 1; i <= end; i++) s += xs[i];
  return s / n;
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

// --- the five rows, each scored at bar index i of SPY (sectors/HYG/VIX matched by date) ---

function floorRow(spy: Series, i: number): { state: CheckState; detail: string } {
  const from = Math.max(0, i - FLOOR_WINDOW + 1);
  let low = Infinity;
  let lowAt = i;
  for (let k = from; k <= i; k++) if (spy.close[k] < low) { low = spy.close[k]; lowAt = k; }
  const above = spy.close[i] / low - 1;
  if (lowAt === i) return { state: "bad", detail: `SPY closed at a new 3-month low (${fmt(low)})` };
  const state: CheckState = above >= FLOOR_CLEAR ? "good" : "bad";
  return { state, detail: `SPY ${pct(above)} above its 3-month closing low of ${fmt(low)} (${spy.dates[lowAt]})` };
}

function breadthRow(spy: Series, i: number, sectors: Series[]): { state: CheckState; detail: string } | null {
  const date = spy.dates[i];
  let up = 0;
  let n = 0;
  for (const s of sectors) {
    const k = s.dates.lastIndexOf(date);
    if (k < 1) continue;
    n++;
    if (s.close[k] > s.close[k - 1]) up++;
  }
  if (n < 8) return null;
  const share = up / n;
  const state: CheckState = share >= 0.7 ? "good" : share <= 0.3 ? "bad" : "mixed";
  return { state, detail: `${up} of ${n} S&P sectors up on the day` };
}

function vixState(v: number): CheckState {
  return v < 20 ? "good" : v > 30 ? "bad" : "mixed";
}

function creditRow(hyg: Series, date: string): { state: CheckState; detail: string } | null {
  const k = hyg.dates.lastIndexOf(date);
  if (k < 50) return null;
  // Dividend-adjusted: HYG's plain price drops every month on its payout, which
  // would read as a slow crack that isn't there.
  const px = hyg.adj;
  const avg = sma(px, k, 50)!;
  let high = 0;
  for (let j = Math.max(0, k - FLOOR_WINDOW + 1); j <= k; j++) high = Math.max(high, px[j]);
  const off = 1 - px[k] / high;
  // A real credit scare moves HYG far more than this (about 5% in Apr 2025,
  // 10%+ in 2022 and 2020); under 3% off the high is "steady".
  const steady = px[k] >= avg || off < 0.03;
  return {
    state: steady ? "good" : "bad",
    detail: steady
      ? `Junk bonds (HYG) steady: ${pct(off)} off their 3-month high`
      : `Junk bonds (HYG) cracking: below their 50-day average, ${pct(off)} off the high`,
  };
}

function ma200Row(spy: Series, i: number): { state: CheckState; detail: string } | null {
  const avg = sma(spy.close, i, 200);
  if (avg == null) return null;
  const above = spy.close[i] >= avg;
  return {
    state: above ? "good" : "later",
    detail: above
      ? `SPY ${fmt(spy.close[i])} above its 200-day average (${fmt(avg)})`
      : `SPY ${fmt(spy.close[i])} still below its 200-day average (${fmt(avg)}); a slow signal that confirms weeks after a bottom`,
  };
}

function summarize(states: CheckState[]): string {
  const order: CheckState[] = ["good", "mixed", "bad", "later"];
  const word: Record<CheckState, string> = { good: "good", mixed: "mixed", bad: "bad", later: "later" };
  return order
    .map((s) => [s, states.filter((x) => x === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${word[s]}`)
    .join(" · ");
}

/** The scorecard; `liveVix` (the page's own VIX) overrides Yahoo's for today. */
export async function getMarketCheck(liveVix: number | null): Promise<MarketCheck | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return withVix(cache.value, liveVix);
  // A slow Yahoo must not hold up the page: give up after 6 s. The fetch keeps
  // going and fills the cache, so the next load shows the card.
  const job = (inflight ??= build().finally(() => (inflight = null)));
  const timeout = new Promise<null>((res) => setTimeout(() => res(null), 6000));
  const m = await Promise.race([job, timeout]);
  return withVix(m, liveVix);
}

let inflight: Promise<MarketCheck | null> | null = null;

async function build(): Promise<MarketCheck | null> {
  try {
    const [spy, vix, hyg, ...sectors] = await Promise.all([series("SPY"), series("^VIX"), series("HYG"), ...SECTORS.map(series)]);
    if (!spy || spy.close.length < 210) {
      cache = { at: Date.now(), value: null };
      return null;
    }
    const secs = sectors.filter((s): s is Series => s != null);
    const last = spy.close.length - 1;
    const back = last - LOOKBACK;

    const score = (i: number) => {
      const date = spy.dates[i];
      const rows: { key: CheckRow["key"]; name: string; r: { state: CheckState; detail: string } | null }[] = [];
      rows.push({ key: "floor", name: "Floor", r: floorRow(spy, i) });
      rows.push({ key: "breadth", name: "Breadth", r: breadthRow(spy, i, secs) });
      const vk = vix ? vix.dates.lastIndexOf(date) : -1;
      const v = vk >= 0 ? vix!.close[vk] : null;
      rows.push({
        key: "vix",
        name: "Fear gauge",
        r: v == null ? null : { state: vixState(v), detail: `VIX ${v.toFixed(1)} (calm is under 20)` },
      });
      rows.push({ key: "credit", name: "Junk bonds", r: hyg ? creditRow(hyg, date) : null });
      rows.push({ key: "ma200", name: "200-day average", r: ma200Row(spy, i) });
      return rows;
    };

    const now = score(last);
    const then = back >= 0 ? score(back) : null;
    const rows: CheckRow[] = now
      .filter((x) => x.r != null)
      .map((x) => ({
        key: x.key,
        name: x.name,
        state: x.r!.state,
        detail: x.r!.detail,
        before: then?.find((t) => t.key === x.key)?.r?.state ?? null,
      }));
    const beforeStates = rows.map((r) => r.before).filter((s): s is CheckState => s != null);
    const value: MarketCheck = {
      asof: spy.dates[last],
      beforeDate: back >= 0 ? spy.dates[back] : null,
      rows,
      summary: summarize(rows.map((r) => r.state)),
      beforeSummary: beforeStates.length ? summarize(beforeStates) : null,
    };
    cache = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}

// Today's VIX row follows the page's own reading (bridge or Sensa), which can be
// fresher than Yahoo's daily bar.
function withVix(m: MarketCheck | null, liveVix: number | null): MarketCheck | null {
  if (!m || liveVix == null) return m;
  const rows = m.rows.map((r) =>
    r.key === "vix" ? { ...r, state: vixState(liveVix), detail: `VIX ${liveVix.toFixed(1)} (calm is under 20)` } : r,
  );
  return { ...m, rows, summary: summarize(rows.map((r) => r.state)) };
}
