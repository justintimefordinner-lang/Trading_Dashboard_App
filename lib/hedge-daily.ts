// The Hedge Desk's routine, run with nobody watching.
//
// The playbook's routine is seven steps after Friday's close. Six of them are
// arithmetic the page already does whenever it is opened: read the four numbers,
// set the dial, add up real exposure, run the cash-in ladder on every hedge, check
// the spending, price the standard hedge, and write the log line. This runs those
// for every account about twenty minutes after each weekday's close, so the log
// fills in and the reading is waiting whether or not anyone opened the page.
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
import { refreshSensaAndWait, sensaDeskStatus } from "./sensa-desk";
import { marketDay, readHedgeLog, recordHedgeLog } from "./hedge-log";
import { hedgeLogLine, hedgeNeeds, hedgeReading } from "./hedge-reading";
import { hedgeBrief } from "./hedge-brief";

const FILE = path.join(process.cwd(), "data", "hedge-daily.json");
const RUN_AT_MIN = 16 * 60 + 20; // 4:20 pm in New York, twenty minutes after the close
const CHECK_EVERY_MS = 5 * 60_000;
const NO_META = { generatedAt: "", source: "" };

export interface HedgeDailyStatus {
  autoDay: string | null; // the market day the scheduled run last covered
  autoAt: string | null; // when that run finished
  ranAt: string | null; // the last run of any kind, scheduled or by hand
  error: string | null;
  accounts: Record<string, { setting: string | null; needs: string[]; brief?: string }>; // brief: the day's order list as text, ready to send
}

const EMPTY: HedgeDailyStatus = { autoDay: null, autoAt: null, ranAt: null, error: null, accounts: {} };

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

async function runOnce(scheduled: boolean): Promise<HedgeDailyStatus> {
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
      const reading = await hedgeReading({
        id: a.id,
        data,
        example: false,
        closedLongs: readClosedFor<ClosedLeap>("leaps-closed.json", { meta: NO_META, closed: [] }, view).closed,
        closedSpreads: readClosedFor<ClosedSpread>("spreads-closed.json", { meta: NO_META, closed: [] }, view).closed,
        today: now,
      });
      const previous = readHedgeLog(a.id).find((l) => l.date < day)?.setting ?? null;
      const line = hedgeLogLine(reading, a.id);
      if (line) recordHedgeLog({ ...line, auto: true });
      const needs = hedgeNeeds(reading, previous);
      if (sensaNote) needs.push(sensaNote);
      accounts[a.id] = { setting: reading.live, needs, brief: hedgeBrief(reading, previous)?.text };
    } catch {
      accounts[a.id] = { setting: null, needs: ["The routine could not be worked out for this account."] };
    }
  }
  return done({ error: null, accounts, ...(scheduled ? { autoDay: day, autoAt: new Date().toISOString() } : {}) });
}

/** Run the routine for every account now. One run at a time: a second caller gets the first run's result. */
export function runHedgeDaily(scheduled: boolean): Promise<HedgeDailyStatus> {
  if (!running) {
    running = runOnce(scheduled).finally(() => {
      running = null;
    });
  }
  return running;
}

/** Weekday and minutes past midnight in New York. */
function newYork(now: Date): { weekend: boolean; mins: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekend: get("weekday") === "Sat" || get("weekday") === "Sun", mins: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

async function tick(): Promise<void> {
  try {
    const now = new Date();
    const ny = newYork(now);
    if (ny.weekend || ny.mins < RUN_AT_MIN) return;
    if (hedgeDailyStatus().autoDay === marketDay(now)) return;
    await runHedgeDaily(true);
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
