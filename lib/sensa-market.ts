// Market data the dashboard used to estimate or go without, read from Sensa
// Market once a sign-in exists (Settings → Sensa Market connection):
//
//   per ticker   dealer gamma (flip, call wall, put wall, max pain), IV rank
//                against the past year, the session's options flow, dark-pool
//                totals, the next earnings date, and the last price;
//   the market   SPX dealer gamma, the fear and greed score, and the session's
//                net call and put premium (Market Tide).
//
// One run covers the approved list, everything held, and the Morning Brief's
// board, and writes data/sensa-market.json. It also folds the earnings dates into
// data/earnings.json, the file the bridge's Morning Brief and quant scan read for
// their earnings gates.
//
// Runs are started by the scheduler (lib/hedge-daily.ts): hourly while the market
// is open, and once after each close. Nothing here is awaited by a page.
//
// Server-only.
import fs from "node:fs";
import path from "node:path";
import { getApproved } from "./approved";
import { readLiveSnapshot } from "./snapshot";
import { sensaAccessToken } from "./sensa-auth";
import { SensaMcp, type Row } from "./sensa-mcp";
import { lastCloseMs, marketOpen } from "./market-clock";
import {
  SENSA_MARKET_PATH,
  readSensaMarketFile,
  type SensaDarkPool,
  type SensaFlow,
  type SensaGamma,
  type SensaIvr,
  type SensaMarketFile,
  type SensaTicker,
} from "./sensa-market-file";

const DATA_DIR = path.join(process.cwd(), "data");
const EARNINGS_PATH = path.join(DATA_DIR, "earnings.json");
const AM_REPORT_PATH = path.join(DATA_DIR, "am_report.json");

const PAUSE_MS = 120;
const MAX_TICKERS = 160;
const ALWAYS = ["SPY", "QQQ", "SMH"];
const OPEN_MAX_AGE_MS = 60 * 60_000;
const SETTLE_MS = 20 * 60_000; // after the close, wait this long for the session's totals
const RETRY_MS = 15 * 60_000;
const IVR_MAX_AGE_MS = 12 * 3_600_000; // IV rank is a daily number

// ---------------------------------------------------------------------------
// Reading the answers
// ---------------------------------------------------------------------------
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const pos = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const round2 = (n: number | null): number | null => (n == null ? null : Math.round(n * 100) / 100);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** get_greeks_analytics → the key levels. Null when the chain gave none. */
export function readGamma(data: Row): SensaGamma | null {
  const summary = obj(data.summary);
  const k = obj(summary.keyLevels);
  const callWall = pos(obj(k.callWall).strike);
  const putWall = pos(obj(k.putWall).strike);
  const flip = pos(k.gammaFlip) ?? pos(summary.gammaFlip);
  if (callWall == null && putWall == null && flip == null) return null;
  const netGex = num(k.netGex);
  return {
    flip: round2(flip),
    callWall,
    putWall,
    maxPain: pos(k.maxPain) ?? pos(obj(summary.maxPain).strike),
    net: netGex != null && netGex < 0 ? "neg" : "pos",
    netGex: netGex != null ? Math.round(netGex) : null,
    spot: round2(pos(summary.spot)),
    asOf: str(summary.asOf) || new Date().toISOString(),
  };
}

function readIvr(data: Row): SensaIvr | null {
  const latest = obj(obj(data.data).latest);
  const rank = num(latest.ivRank);
  const date = str(latest.date);
  if (rank == null || !date) return null;
  return { rank: Math.round(rank * 10) / 10, iv: pos(latest.iv), date, at: new Date().toISOString() };
}

function readFlow(data: Row): SensaFlow | null {
  const t = obj(data.totals);
  const trades = num(t.tradeCount);
  const date = str(data.date);
  if (!date || trades == null || trades <= 0) return null;
  return {
    date,
    trades,
    callPremium: Math.round(num(t.callPremium) ?? 0),
    putPremium: Math.round(num(t.putPremium) ?? 0),
    bullishPremium: Math.round(num(t.bullishPremium) ?? 0),
    bearishPremium: Math.round(num(t.bearishPremium) ?? 0),
  };
}

function readDarkPool(data: Row): SensaDarkPool | null {
  const total = num(data.totalValue);
  const date = str(data.date);
  if (!date || total == null || total <= 0) return null;
  const s = obj(data.sentiment);
  return {
    date,
    prints: num(data.totalPrints) ?? 0,
    totalValue: Math.round(total),
    buyValue: Math.round(num(obj(s.buy).value) ?? 0),
    sellValue: Math.round(num(obj(s.sell).value) ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Who to fetch
// ---------------------------------------------------------------------------
const TICKER_RE = /^[A-Z][A-Z0-9.]{0,7}$/;

function universe(): string[] {
  const out = new Set<string>(ALWAYS);
  const add = (s: unknown) => {
    const sym = typeof s === "string" ? s.trim().toUpperCase() : "";
    if (TICKER_RE.test(sym)) out.add(sym);
  };
  try {
    for (const s of getApproved()) add(s);
  } catch {
    /* no approved list */
  }
  try {
    const snap = readLiveSnapshot();
    if (snap) {
      for (const acct of Object.values(snap.data)) {
        for (const e of acct.equities ?? []) add(e.symbol);
        for (const o of acct.options ?? []) add(o.symbol);
      }
    }
  } catch {
    /* no snapshot */
  }
  try {
    const brief = JSON.parse(fs.readFileSync(AM_REPORT_PATH, "utf8")) as { board?: { sym?: string }[]; screened?: { sym?: string }[] };
    for (const r of [...(brief.board ?? []), ...(brief.screened ?? [])]) add(r?.sym);
  } catch {
    /* no brief */
  }
  return [...out].sort().slice(0, MAX_TICKERS);
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------
function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

/** Fold Sensa's earnings dates into the bridge's earnings file: {SYM: "YYYY-MM-DD"}. */
function mergeEarnings(dates: Record<string, string>): void {
  if (Object.keys(dates).length === 0) return;
  let existing: Record<string, string> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(EARNINGS_PATH, "utf8")) as Record<string, unknown>;
    for (const [k, v] of Object.entries(raw ?? {})) if (typeof v === "string" && v) existing[k.toUpperCase()] = v;
  } catch {
    existing = {};
  }
  const merged = { ...existing, ...dates };
  if (JSON.stringify(merged) === JSON.stringify(existing)) return;
  try {
    const tmp = `${EARNINGS_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2));
    fs.renameSync(tmp, EARNINGS_PATH);
  } catch {
    /* the bridge's file is not ours to write here: its own dates stand */
  }
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------
async function build(mcp: SensaMcp, previous: SensaMarketFile | null): Promise<SensaMarketFile> {
  const symbols = universe();
  const tickers: Record<string, SensaTicker> = {};
  for (const s of symbols) tickers[s] = { ...(previous?.tickers?.[s] ?? {}) };
  const today = new Date().toISOString().slice(0, 10);
  const quiet = async <T>(run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch {
      return null; // one ticker's miss keeps what the last run had
    } finally {
      await sleep(PAUSE_MS);
    }
  };

  // Names, earnings dates and last prices come many to a call.
  const earnings: Record<string, string> = {};
  for (let i = 0; i < symbols.length; i += 150) {
    const chunk = symbols.slice(i, i + 150);
    const batch = await quiet(() => mcp.call("get_symbols_batch", { tickers: chunk, fields: ["symbol", "name", "nextEarningsDate"] }));
    const rows = obj(batch?.data.data);
    for (const s of chunk) {
      const r = obj(rows[s]);
      if (str(r.name)) tickers[s].name = str(r.name);
      const next = str(r.nextEarningsDate).slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(next) && next >= today) {
        tickers[s].nextEarnings = next;
        earnings[s] = next;
      } else if ("nextEarningsDate" in r) tickers[s].nextEarnings = null;
    }
  }
  for (let i = 0; i < symbols.length; i += 90) {
    const chunk = symbols.slice(i, i + 90);
    const quotes = await quiet(() => mcp.call("get_live_quotes", { symbols: chunk }));
    const inner = obj(quotes?.data.quotes).quote;
    for (const q of Array.isArray(inner) ? (inner as Row[]) : inner ? [inner as Row] : []) {
      const s = str(q?.symbol).toUpperCase();
      if (!tickers[s]) continue;
      const last = pos(q.last);
      if (last != null) {
        tickers[s].last = last;
        tickers[s].changePct = num(q.change_percentage);
      }
    }
  }

  for (const s of symbols) {
    const t = tickers[s];
    const gamma = await quiet(() => mcp.call("get_greeks_analytics", { symbol: s }));
    const g = gamma ? readGamma(gamma.data) : null;
    if (g) t.gamma = g;

    const ivrAge = t.ivr ? Date.now() - Date.parse(t.ivr.at) : Infinity;
    if (!(ivrAge < IVR_MAX_AGE_MS)) {
      const ivr = await quiet(() => mcp.call("get_iv_rank", { ticker: s, timespan: "1w" }));
      const r = ivr ? readIvr(ivr.data) : null;
      if (r) t.ivr = r;
    }

    const flow = await quiet(() => mcp.call("get_ticker_options_flow", { ticker: s }));
    const f = flow ? readFlow(flow.data) : null;
    if (f) t.flow = f;

    const dark = await quiet(() => mcp.call("get_dark_pool_for_symbol", { symbol: s, view: "summary" }));
    const d = dark ? readDarkPool(dark.data) : null;
    if (d) t.darkPool = d;
  }

  const market: SensaMarketFile["market"] = { ...(previous?.market ?? {}) };
  const spx = await quiet(() => mcp.call("get_greeks_analytics", { symbol: "SPX" }));
  const spxGamma = spx ? readGamma(spx.data) : null;
  if (spxGamma) market.spx = spxGamma;

  const fg = await quiet(() => mcp.call("get_fear_greed", {}));
  const fgSummary = obj(fg?.data.summary);
  const score = num(fgSummary.score);
  if (score != null) market.fearGreed = { score, label: str(fgSummary.label), cnn: round2(num(fgSummary.cnnScore)), date: str(obj(fg?.data.meta).dataDate) };

  const tide = await quiet(() => mcp.call("get_market_tide", {}));
  const points = Array.isArray(tide?.data.points) ? (tide?.data.points as Row[]) : [];
  const lastPoint = obj(points[points.length - 1]);
  const netCall = num(lastPoint.netCallPremium);
  const netPut = num(lastPoint.netPutPremium);
  if (netCall != null && netPut != null) market.tide = { date: str(tide?.data.date), netCallPremium: Math.round(netCall), netPutPremium: Math.round(netPut), at: str(lastPoint.timestamp) };

  mergeEarnings(earnings);
  return { meta: { asOf: new Date().toISOString(), source: "sensa-market", tickers: symbols.length }, tickers, market };
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------
let running: Promise<void> | null = null;
let lastTry = 0;
let lastError: string | null = null;

export function sensaMarketStatus(): { fetching: boolean; asOf: string | null; tickers: number; lastError: string | null } {
  const file = readSensaMarketFile();
  return { fetching: running != null, asOf: file?.meta.asOf ?? null, tickers: file?.meta.tickers ?? 0, lastError };
}

async function runOnce(token: string): Promise<void> {
  lastTry = Date.now();
  try {
    const mcp = new SensaMcp(token);
    await mcp.open();
    const file = await build(mcp, readSensaMarketFile());
    writeJson(SENSA_MARKET_PATH, file);
    lastError = null;
  } catch (err) {
    lastError = err instanceof Error ? err.message.slice(0, 200) : "The fetch failed.";
  }
}

/** Start a run in the background unless one is going. False when not signed in. */
export function startSensaMarketRefresh(): boolean {
  const token = sensaAccessToken();
  if (!token) return false;
  if (!running) {
    running = runOnce(token).finally(() => {
      running = null;
    });
  }
  return true;
}

/** Called by the scheduler: fetch when the file is stale. Hourly with the market
 *  open; once after each close, when the session's totals have settled. Never
 *  throws and never waits. */
export function refreshSensaMarketIfStale(): void {
  try {
    if (running || !sensaAccessToken()) return;
    const now = new Date();
    if (now.getTime() - lastTry < RETRY_MS) return;
    const file = readSensaMarketFile();
    const at = file ? Date.parse(file.meta.asOf) : 0;
    let stale: boolean;
    if (marketOpen(now)) stale = now.getTime() - at > OPEN_MAX_AGE_MS;
    else {
      const settled = lastCloseMs(now) + SETTLE_MS;
      stale = now.getTime() >= settled && at < settled;
    }
    if (stale) startSensaMarketRefresh();
  } catch {
    /* an optional feed must never break the schedule */
  }
}
