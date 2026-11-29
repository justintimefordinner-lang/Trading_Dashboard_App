// Sensa Market data for the Hedge Desk, fetched by the dashboard itself once a
// Sensa sign-in exists (Settings → Sensa Market connection).
//
// It calls the Sensa Market MCP server's tools directly over HTTPS with the saved
// token. No model is involved. One run writes data/hedge-desk-sensa.json:
//   * chains — the put side of QQQ and SMH, thinned to the expirations and strikes
//              the hedge playbook's shapes use;
//   * vx     — this month's and next month's VIX futures. Sensa has no futures
//              feed, but a VIX option is an option on the VIX future of its own
//              expiration, so the future falls out of put-call parity: strike +
//              call − put, at the strike where the two cost the same;
//   * vol    — today's percent move in VIX and VXN.
//
// The server cuts a tool's text answer at 60,000 characters. Chains and quotes
// also come as structured content, which is whole. The expirations list comes as
// text only and is always cut, inside its trailing list of contract symbols, so
// the dates are read out of the text by pattern instead of parsing it.
//
// Runs are started in the background (never awaited by a page) when the file is
// stale: older than 15 minutes with the market open, or 18 hours with it closed.
//
// Server-only.
import fs from "node:fs";
import path from "node:path";
import { SENSA_MCP_URL, sensaAccessToken } from "./sensa-auth";
import { HEDGE_DESK_SENSA_PATH } from "./hedge-desk";

const STATUS_PATH = path.join(process.cwd(), "data", "sensa-status.json");
const PROTOCOL = "2025-06-18";
const PAUSE_MS = 300;
const FUNDS = ["QQQ", "SMH"] as const;
const OPEN_MAX_AGE_MS = 15 * 60_000;
const CLOSED_MAX_AGE_MS = 18 * 3_600_000;

// One chain window per kind of hedge:
//   first/last day out, strike band as shares of spot, the days out the shapes
//   sit at, and whether a fund over $200 keeps $5 strikes only.
const WINDOWS: { first: number; last: number; lo: number; hi: number; targets: number[]; coarse: boolean }[] = [
  { first: 4, last: 17, lo: 0.93, hi: 0.99, targets: [10], coarse: false }, // the Crisis floor put
  { first: 38, last: 98, lo: 0.78, hi: 1.0, targets: [49, 56, 76], coarse: true }, // spreads, crisis spreads, far puts
];
const EXPIRIES_PER_TARGET = 2;
const COARSE_ABOVE = 200;
const VX_MIN_DAYS = 7; // a future this close to settlement is no longer "this month's"

type Row = Record<string, unknown>;
interface ToolAnswer {
  data: Row; // structured content, or the text parsed as JSON; {} when neither
  text: string; // the raw text part, possibly cut by the server
}

export class SensaRefused extends Error {
  constructor() {
    super("Sensa Market refused the saved sign-in.");
  }
}

// ---------------------------------------------------------------------------
// The MCP connection: just enough of streamable HTTP to call tools
// ---------------------------------------------------------------------------
class SensaMcp {
  private session: string | null = null;
  private nextId = 1;
  constructor(private readonly token: string) {}

  private async post(method: string, params: unknown, notify = false): Promise<Row> {
    const body: Row = { jsonrpc: "2.0", method };
    if (params !== undefined) body.params = params;
    if (!notify) body.id = this.nextId++;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL,
    };
    if (this.session) headers["Mcp-Session-Id"] = this.session;
    const res = await fetch(SENSA_MCP_URL, { method: "POST", headers, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(90_000) });
    if (res.status === 401) throw new SensaRefused();
    if (!res.ok) throw new Error(`Sensa Market answered ${res.status}.`);
    const session = res.headers.get("mcp-session-id");
    if (session) this.session = session;
    if (notify) return {};
    const text = await res.text();
    if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      // The answer is the last data: line that carries a result or an error.
      let answer: Row = {};
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("data:")) continue;
        try {
          const msg = JSON.parse(line.slice(5).trim()) as Row;
          if (msg && typeof msg === "object" && ("result" in msg || "error" in msg)) answer = msg;
        } catch {
          /* not a JSON line */
        }
      }
      return answer;
    }
    try {
      const parsed = JSON.parse(text) as Row;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  async open(): Promise<void> {
    const opened = await this.post("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "portfolio-dashboard", version: "1" } });
    if (!("result" in opened)) throw new Error("Sensa Market did not open a session.");
    await this.post("notifications/initialized", undefined, true);
  }

  async call(name: string, args: Row): Promise<ToolAnswer> {
    const msg = await this.post("tools/call", { name, arguments: args });
    if ("error" in msg) throw new Error(`${name}: ${JSON.stringify(msg.error).slice(0, 160)}`);
    const result = (msg.result ?? {}) as Row;
    if (result.isError) throw new Error(`${name} failed at Sensa Market.`);
    let text = "";
    for (const part of Array.isArray(result.content) ? (result.content as Row[]) : []) {
      if (part && part.type === "text" && typeof part.text === "string") {
        text = part.text;
        break;
      }
    }
    const structured = result.structuredContent as Row | undefined;
    if (structured && typeof structured === "object") {
      const data = (structured.data ?? structured) as Row;
      if (data && typeof data === "object") return { data, text };
    }
    try {
      const parsed = JSON.parse(text) as Row;
      if (parsed && typeof parsed === "object") return { data: parsed, text };
    } catch {
      /* cut short by the server, or not JSON */
    }
    return { data: {}, text };
  }
}

// ---------------------------------------------------------------------------
// Reading the answers
// ---------------------------------------------------------------------------
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DAY_MS = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const daysBetween = (from: Date, iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - from.getTime()) / DAY_MS);

function listOf(container: unknown, key: string): Row[] {
  const inner = container && typeof container === "object" ? (container as Row)[key] : container;
  const rows = Array.isArray(inner) ? inner : inner && typeof inner === "object" ? [inner] : Array.isArray(container) ? container : [];
  return (rows as unknown[]).filter((r): r is Row => Boolean(r) && typeof r === "object");
}

function quoteMap(a: ToolAnswer): Map<string, Row> {
  const out = new Map<string, Row>();
  for (const q of listOf(a.data.quotes, "quote")) out.set(String(q.symbol ?? "").toUpperCase(), q);
  return out;
}
const lastPrice = (q: Row | undefined): number | null => {
  const v = num(q?.last);
  return v != null && v > 0 ? v : null;
};
function pctMove(q: Row | undefined): number | null {
  const last = lastPrice(q);
  const prev = num(q?.prevclose);
  return last != null && prev != null && prev > 0 ? Math.round((last / prev - 1) * 10_000) / 100 : null;
}

/** Expiration dates from a get_option_expirations answer. Its text is always cut
 *  by the server, so parsing fails and the dates are picked out by pattern. */
function expirationDates(a: ToolAnswer): string[] {
  const parsed = a.data.expirations;
  if (parsed && typeof parsed === "object") return Object.keys(parsed as Row).map((k) => k.slice(0, 10));
  const found = new Set<string>();
  for (const m of a.text.matchAll(/"(\d{4}-\d{2}-\d{2})[^"]*"\s*:\s*\[/g)) found.add(m[1]);
  return [...found].sort();
}

function pickExpirations(listed: string[], today: Date, first: number, last: number, targets: number[]): string[] {
  const inside = listed.map((exp) => ({ exp, dte: daysBetween(today, exp) })).filter((e) => e.dte >= first && e.dte <= last);
  const keep = new Set<string>();
  for (const target of targets) {
    const nearest = [...inside].sort((a, b) => Math.abs(a.dte - target) - Math.abs(b.dte - target)).slice(0, EXPIRIES_PER_TARGET);
    for (const e of nearest) keep.add(e.exp);
  }
  return [...keep].sort();
}

interface PutRow {
  exp: string;
  dte: number;
  strike: number;
  bid: number;
  ask: number;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

function thinPuts(rows: Row[], exp: string, spot: number, lo: number, hi: number, coarse: boolean, today: Date): PutRow[] {
  const dte = daysBetween(today, exp);
  const out: PutRow[] = [];
  for (const r of rows) {
    if (String(r.option_type ?? "").toLowerCase() !== "put") continue;
    const strike = num(r.strike);
    const ask = num(r.ask);
    if (strike == null || ask == null || ask <= 0) continue;
    if (strike < lo * spot || strike > hi * spot) continue;
    if (coarse && Math.abs(strike / 5 - Math.round(strike / 5)) > 1e-6) continue;
    out.push({ exp, dte, strike: round2(strike), bid: round2(num(r.bid) ?? 0), ask: round2(ask) });
  }
  return out.sort((a, b) => a.strike - b.strike);
}

/** The VIX future behind one expiration's options: strike + call − put at the
 *  strike where the call and the put are closest in price. */
function impliedFuture(rows: Row[]): number | null {
  const calls = new Map<number, number>();
  const puts = new Map<number, number>();
  for (const r of rows) {
    const strike = num(r.strike);
    const bid = num(r.bid);
    const ask = num(r.ask);
    if (strike == null || bid == null || ask == null || bid <= 0 || ask <= 0) continue;
    (String(r.option_type ?? "").toLowerCase() === "call" ? calls : puts).set(strike, (bid + ask) / 2);
  }
  let best: { k: number; gap: number } | null = null;
  for (const [k, c] of calls.entries()) {
    const p = puts.get(k);
    if (p == null) continue;
    const gap = Math.abs(c - p);
    if (best == null || gap < best.gap) best = { k, gap };
  }
  if (best == null) return null;
  const future = best.k + (calls.get(best.k) ?? 0) - (puts.get(best.k) ?? 0);
  return future > 5 && future < 150 ? round2(future) : null;
}

function thirdFriday(year: number, month0: number): Date {
  const first = new Date(Date.UTC(year, month0, 1));
  return new Date(first.getTime() + (((5 - first.getUTCDay() + 7) % 7) + 14) * DAY_MS);
}
/** Standard monthly VIX settlements from today on: the Wednesday 30 days before
 *  the third Friday of the month after. */
function vixMonthlies(today: Date, n = 6): string[] {
  const out: string[] = [];
  let y = today.getUTCFullYear();
  let m = today.getUTCMonth();
  while (out.length < n) {
    const ny = m === 11 ? y + 1 : y;
    const nm = m === 11 ? 0 : m + 1;
    const settles = new Date(thirdFriday(ny, nm).getTime() - 30 * DAY_MS);
    if (settles.getTime() >= today.getTime()) out.push(isoDay(settles));
    y = ny;
    m = nm;
  }
  return out;
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------
interface SensaDeskFile {
  meta: { asOf: string; source: string };
  chains: Record<string, { sym: string; price: number; puts: PutRow[] } | null>;
  vx: { front: { sym: string; price: number; exp: string }; next: { sym: string; price: number; exp: string }; method: string } | null;
  vol: { vixChgPct?: number; vxnChgPct?: number } | null;
  levels: { vix: number | null; vxn: number | null };
}

async function build(mcp: SensaMcp): Promise<SensaDeskFile> {
  const today = utcDay(new Date());
  const quotes = quoteMap(await mcp.call("get_live_quotes", { symbols: ["VIX", "VXN", ...FUNDS] }));

  const chains: SensaDeskFile["chains"] = {};
  for (const sym of FUNDS) {
    const spot = lastPrice(quotes.get(sym));
    const puts: PutRow[] = [];
    if (spot != null) {
      await sleep(PAUSE_MS);
      const listed = expirationDates(await mcp.call("get_option_expirations", { underlying: sym, withSettlementTime: false }));
      for (const w of WINDOWS) {
        for (const exp of pickExpirations(listed, today, w.first, w.last, w.targets)) {
          await sleep(PAUSE_MS);
          const rows = listOf((await mcp.call("get_option_chain", { underlying: sym, expirations: [exp] })).data.options, "option");
          puts.push(...thinPuts(rows, exp, spot, w.lo, w.hi, w.coarse && spot >= COARSE_ABOVE, today));
        }
      }
    }
    puts.sort((a, b) => a.dte - b.dte || a.strike - b.strike);
    chains[sym] = spot != null && puts.length > 0 ? { sym, price: round2(spot), puts } : null;
  }

  let vx: SensaDeskFile["vx"] = null;
  await sleep(PAUSE_MS);
  const listedVix = new Set(expirationDates(await mcp.call("get_option_expirations", { underlying: "VIX", withSettlementTime: false })));
  const months = vixMonthlies(today).filter((d) => daysBetween(today, d) > VX_MIN_DAYS && listedVix.has(d)).slice(0, 2);
  if (months.length === 2) {
    const legs: { sym: string; price: number; exp: string }[] = [];
    for (const exp of months) {
      await sleep(PAUSE_MS);
      const price = impliedFuture(listOf((await mcp.call("get_option_chain", { underlying: "VIX", expirations: [exp] })).data.options, "option"));
      if (price == null) break;
      legs.push({ sym: `VIX options ${exp}`, price, exp });
    }
    if (legs.length === 2) vx = { front: legs[0], next: legs[1], method: "put-call parity on VIX options" };
  }

  const vol: { vixChgPct?: number; vxnChgPct?: number } = {};
  const vixMove = pctMove(quotes.get("VIX"));
  const vxnMove = pctMove(quotes.get("VXN"));
  if (vixMove != null) vol.vixChgPct = vixMove;
  if (vxnMove != null) vol.vxnChgPct = vxnMove;
  return {
    meta: { asOf: new Date().toISOString(), source: "sensa-market" },
    chains,
    vx,
    vol: Object.keys(vol).length ? vol : null,
    levels: { vix: lastPrice(quotes.get("VIX")), vxn: lastPrice(quotes.get("VXN")) },
  };
}

// ---------------------------------------------------------------------------
// Status, scheduling, and the background run
// ---------------------------------------------------------------------------
export interface SensaDeskStatus {
  fetching: boolean;
  lastFetchAt: string | null; // the last run that wrote data
  summary: string | null; // what that run found, in words
  lastError: string | null; // why the latest run failed; null after a good one
  refused: boolean; // the server refused the saved sign-in: sign in again
}

const EMPTY: SensaDeskStatus = { fetching: false, lastFetchAt: null, summary: null, lastError: null, refused: false };
let running: Promise<void> | null = null;

function readStatus(): SensaDeskStatus {
  try {
    return { ...EMPTY, ...(JSON.parse(fs.readFileSync(STATUS_PATH, "utf8")) as Partial<SensaDeskStatus>) };
  } catch {
    return { ...EMPTY };
  }
}
function writeFile(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}
function saveStatus(patch: Partial<SensaDeskStatus>): void {
  try {
    writeFile(STATUS_PATH, { ...readStatus(), ...patch, fetching: false });
  } catch {
    /* a read-only data folder: nothing to record */
  }
}

export function sensaDeskStatus(): SensaDeskStatus {
  return { ...readStatus(), fetching: running != null };
}

/** Forget the last run's outcome (after a disconnect or a fresh sign-in). */
export function resetSensaDeskStatus(): void {
  saveStatus({ lastError: null, refused: false });
}

async function runOnce(token: string): Promise<void> {
  try {
    const mcp = new SensaMcp(token);
    await mcp.open();
    const file = await build(mcp);
    writeFile(HEDGE_DESK_SENSA_PATH, file);
    const counts = FUNDS.map((s) => `${s} ${file.chains[s]?.puts.length ?? 0} puts`).join(", ");
    const curve = file.vx ? `VIX futures ${file.vx.front.price.toFixed(2)} and ${file.vx.next.price.toFixed(2)}` : "no VIX curve";
    saveStatus({ lastFetchAt: file.meta.asOf, summary: `${counts}; ${curve}`, lastError: null, refused: false });
  } catch (err) {
    if (err instanceof SensaRefused) saveStatus({ lastError: "Sensa Market refused the saved sign-in. Connect again.", refused: true });
    else saveStatus({ lastError: err instanceof Error ? err.message.slice(0, 200) : "The fetch failed." });
  }
}

/** Start a run in the background unless one is going. False when not signed in. */
export function startSensaRefresh(): boolean {
  const token = sensaAccessToken();
  if (!token) return false;
  if (!running) {
    running = runOnce(token).finally(() => {
      running = null;
    });
  }
  return true;
}

/** Fetch now and wait for it to finish (the daily run wants fresh chains before it
 *  prices anything). Resolves either way; the outcome is in sensaDeskStatus(). */
export async function refreshSensaAndWait(): Promise<void> {
  if (startSensaRefresh() && running) await running;
}

function marketOpenNow(now = new Date()): boolean {
  // New York wall-clock time, without a tz database dependency beyond Intl.
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  if (get("weekday") === "Sat" || get("weekday") === "Sun") return false;
  const mins = (Number(get("hour")) % 24) * 60 + Number(get("minute"));
  return mins >= 570 && mins < 960;
}

/** Called when the Hedge Desk loads: refresh in the background if the data is
 *  stale. Never throws and never waits. A refused sign-in is not retried until
 *  the user connects again. */
export function refreshSensaIfStale(): void {
  try {
    if (running || !sensaAccessToken()) return;
    const status = readStatus();
    if (status.refused) return;
    let age = Infinity;
    try {
      age = Date.now() - fs.statSync(HEDGE_DESK_SENSA_PATH).mtimeMs;
    } catch {
      /* no file yet */
    }
    // After a failure, wait out the same interval before trying again.
    const lastTry = (() => {
      try {
        return Date.now() - fs.statSync(STATUS_PATH).mtimeMs;
      } catch {
        return Infinity;
      }
    })();
    const maxAge = marketOpenNow() ? OPEN_MAX_AGE_MS : CLOSED_MAX_AGE_MS;
    if (age > maxAge && (status.lastError == null || lastTry > OPEN_MAX_AGE_MS)) startSensaRefresh();
  } catch {
    /* an optional feed must never break the page */
  }
}
