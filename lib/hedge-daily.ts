// The Hedge Desk's routine, run with nobody watching.
//
// The playbook's routine is seven steps after Friday's close. Six of them are
// arithmetic the page already does whenever it is opened: read the four numbers,
// set the dial, add up real exposure, run the cash-in ladder on every hedge, check
// the spending, price the standard hedge, and write the log line. This runs those
// for every account three times each weekday (HEDGE_RUNS below): before the open,
// at midday and about twenty minutes after the close. So the log fills in and the
// brief is waiting whether or not anyone opened the page.
//
// It never places an order. Buying and selling stay with the user; what it finds
// for them to do is kept in data/hedge-daily.json and shown on the page.
//
// Server-only. Started once per server process from instrumentation.ts.
import fs from "node:fs";
import path from "node:path";
import type { ClosedLeap, ClosedSpread } from "./types";
import { DEMO_MODE } from "./demo";
import { readLiveSnapshot } from "./snapshot";
import { readClosedFor } from "./closed-files";
import { sensaAccessToken } from "./sensa-auth";
import { refreshSensaAndWait, refreshSensaIfStale, sensaDeskStatus } from "./sensa-desk";
import { marketDay, readHedgeLog, recordHedgeLog } from "./hedge-log";
import { hedgeLogLine, hedgeNeeds, hedgeReading } from "./hedge-reading";
import { hedgeBrief } from "./hedge-brief";
import { refreshSensaMarketIfStale } from "./sensa-market";

const FILE = path.join(process.cwd(), "data", "hedge-daily.json");
/** When the routine runs by itself, each weekday. `at` is minutes past midnight on
 *  that zone's own clock, so daylight saving needs no attention. The midday run is
 *  set on the owner's clock (Mountain time); the other two follow the market's. */
export const HEDGE_RUNS = [
  { key: "pre", label: "before the open", zone: "America/New_York", at: 8 * 60 + 55, clock: "8:55 am New York time" },
  { key: "midday", label: "midday", zone: "America/Denver", at: 12 * 60, clock: "12:00 pm Mountain time" },
  { key: "close", label: "after the close", zone: "America/New_York", at: 16 * 60 + 20, clock: "4:20 pm New York time" },
] as const;
export type HedgeRunKey = (typeof HEDGE_RUNS)[number]["key"];
const CHECK_EVERY_MS = 5 * 60_000;
const NO_META = { generatedAt: "", source: "" };

export interface HedgeDailyStatus {
  autoDay: string | null; // the market day the scheduled run last covered
  autoAt: string | null; // when that run finished
  autoRun: string | null; // which scheduled run that was, in words ("before the open", "midday", "after the close")
  runs: Partial<Record<HedgeRunKey, string>>; // the market day each scheduled run last covered
  ranAt: string | null; // the last run of any kind, scheduled or by hand
  error: string | null;
  accounts: Record<string, { setting: string | null; needs: string[]; brief?: string }>; // brief: the day's order list as text, ready to send
}

const EMPTY: HedgeDailyStatus = { autoDay: null, autoAt: null, autoRun: null, runs: {}, ranAt: null, error: null, accounts: {} };

export function hedgeDailyStatus(): HedgeDailyStatus {
  try {
    return { ...EMPTY, ...(JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<HedgeDailyStatus>) };
  } catch {
    return { ...EMPTY };
  }
}

function save(status: HedgeDailyStatus): void {
  try {
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(status));
    fs.renameSync(tmp, FILE);
  } catch {
    /* a read-only data folder: nothing to record */
  }
}

let running: Promise<HedgeDailyStatus> | null = null;

async function runOnce(due: HedgeRunKey[]): Promise<HedgeDailyStatus> {
  const before = hedgeDailyStatus();
  const now = new Date();
  const day = marketDay(now);
  const done = (patch: Partial<HedgeDailyStatus>): HedgeDailyStatus => {
    const next: HedgeDailyStatus = { ...before, ranAt: new Date().toISOString(), ...patch };
    save(next);
    return next;
  };

  const snap = readLiveSnapshot();
  if (!snap) return done({ error: "No account data yet: the data bridge has not written a snapshot." });

  // Fresh chains and the VIX curve first, when Sensa Market is connected. A failed
  // fetch is not fatal: the reading falls back to what is on disk.
  let sensaNote: string | null = null;
  if (sensaAccessToken()) {
    try {
      await refreshSensaAndWait();
    } catch {
      /* reported through the Sensa status below */
    }
    const s = sensaDeskStatus();
    if (s.refused) sensaNote = "Sensa Market needs a new sign-in: reconnect in Settings. Chains and the VIX curve are not updating.";
    else if (s.lastError) sensaNote = `The fetch from Sensa Market failed (${s.lastError}). Prices here are from the last good fetch.`;
  }

  const accounts: HedgeDailyStatus["accounts"] = {};
  for (const a of snap.accounts) {
    const data = snap.data[a.id];
    if (!data) continue;
    try {
      const view = new Set([a.id]);
      const previous = readHedgeLog(a.id).find((l) => l.date < day)?.setting ?? null;
      const reading = await hedgeReading({
        id: a.id,
        data,
        example: false,
        closedLongs: readClosedFor<ClosedLeap>("leaps-closed.json", { meta: NO_META, closed: [] }, view).closed,
        closedSpreads: readClosedFor<ClosedSpread>("spreads-closed.json", { meta: NO_META, closed: [] }, view).closed,
        today: now,
        last: previous,
      });
      const line = hedgeLogLine(reading, a.id);
      if (line) recordHedgeLog({ ...line, auto: true });
      const needs = hedgeNeeds(reading, previous);
      if (sensaNote) needs.push(sensaNote);
      accounts[a.id] = { setting: reading.live, needs, brief: hedgeBrief(reading, previous)?.text };
    } catch {
      accounts[a.id] = { setting: null, needs: ["The routine could not be worked out for this account."] };
    }
  }
  if (!due.length) return done({ error: null, accounts });
  // One run covers every scheduled slot that had come due (several, after the server was down).
  const runs = { ...before.runs };
  for (const key of due) runs[key] = day;
  const last = HEDGE_RUNS.filter((r) => due.includes(r.key)).pop();
  return done({ error: null, accounts, runs, autoDay: day, autoAt: new Date().toISOString(), autoRun: last ? last.label : null });
}

/** Run the routine for every account now. `due` names the scheduled runs this one
 *  stands for; empty when it was started by hand. One run at a time: a second caller
 *  gets the first run's result. */
export function runHedgeDaily(due: HedgeRunKey[] = []): Promise<HedgeDailyStatus> {
  if (!running) {
    running = runOnce(due).finally(() => {
      running = null;
    });
  }
  return running;
}

/** Weekday and minutes past midnight on one zone's clock. */
function clockIn(zone: string, now: Date): { weekend: boolean; mins: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekend: get("weekday") === "Sat" || get("weekday") === "Sun", mins: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

async function tick(): Promise<void> {
  // Keep Sensa's readings current whether or not a page is open: VXN on the
  // volatility pages comes from them. It fetches only when its file is stale.
  refreshSensaIfStale();
  refreshSensaMarketIfStale();
  try {
    const now = new Date();
    const day = marketDay(now);
    const done = hedgeDailyStatus().runs;
    const due = HEDGE_RUNS.filter((r) => {
      const c = clockIn(r.zone, now);
      return !c.weekend && c.mins >= r.at && done[r.key] !== day;
    }).map((r) => r.key);
    if (due.length) await runHedgeDaily(due);
  } catch {
    /* tried again at the next check */
  }
}

let started = false;

/** Start the daily schedule. Safe to call more than once. */
export function startHedgeSchedule(): void {
  if (started || DEMO_MODE) return;
  started = true;
  setInterval(() => void tick(), CHECK_EVERY_MS);
}
