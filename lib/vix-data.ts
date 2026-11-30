// Server-side loader for the VIX/volatility snapshot (data/vix.json), refreshed
// by the data bridge (VIX index + SPY historicals).
//
// Two of its numbers are taken from Sensa Market when a sign-in exists and its
// reading is current (data/hedge-desk-sensa.json, written by lib/sensa-desk.ts):
//   * VXN, always. Schwab does not quote VXN, so the bridge can only carry
//     Yahoo's last close, which is yesterday's number all through the session.
//   * VIX, only when the bridge has stopped writing (the Schwab sign-in lapsed),
//     so the volatility pages keep reading the market while the account pages wait.
import fs from "node:fs";
import path from "node:path";
import type { VixSnapshot } from "./vix";
import { exampleVix } from "./example-vix";

export const VIX_PATH = path.join(process.cwd(), "data", "vix.json");
const SENSA_PATH = path.join(process.cwd(), "data", "hedge-desk-sensa.json");

/** With the market open, a Sensa reading older than this is no longer "now". */
const LIVE_MAX_AGE_MS = 30 * 60_000;
/** The bridge writes every minute; quiet for this long means it has stopped. */
const BRIDGE_QUIET_MS = 30 * 60_000;

const level = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** New York's weekday (1 Mon … 7 Sun) and minutes past midnight. */
function newYork(now: Date): { day: number; mins: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { day, mins: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** Is a reading taken at `at` still the current one? With the market open it must
 *  be recent; with it closed it must have been taken after the last close, so it
 *  is the closing level and not a mid-session one. */
function current(at: number, now: Date): boolean {
  const { day, mins } = newYork(now);
  const weekday = day >= 1 && day <= 5;
  if (weekday && mins >= 570 && mins < 960) return now.getTime() - at <= LIVE_MAX_AGE_MS;
  let back: number; // minutes since the last weekday 4:00 pm
  if (weekday && mins >= 960) back = mins - 960;
  else {
    let d = 1;
    while ((((day - d - 1) % 7) + 7) % 7 >= 5) d++; // step back over Saturday and Sunday
    back = mins + (d - 1) * 1440 + 480;
  }
  return at >= now.getTime() - back * 60_000;
}

function sensaLevels(): { at: number; vix: number | null; vxn: number | null } | null {
  try {
    const file = JSON.parse(fs.readFileSync(SENSA_PATH, "utf8")) as { meta?: { asOf?: string }; levels?: { vix?: unknown; vxn?: unknown } };
    const at = Date.parse(file.meta?.asOf ?? "");
    if (!Number.isFinite(at)) return null;
    return { at, vix: level(file.levels?.vix), vxn: level(file.levels?.vxn) };
  } catch {
    return null;
  }
}

export function getVixSnapshot(example = false): VixSnapshot | null {
  if (example) return exampleVix;
  let snap: VixSnapshot | null = null;
  let written = 0;
  try {
    const parsed = JSON.parse(fs.readFileSync(VIX_PATH, "utf8")) as VixSnapshot;
    if (parsed?.inputs && typeof parsed.inputs.vix === "number") {
      snap = parsed;
      written = fs.statSync(VIX_PATH).mtimeMs;
    }
  } catch {
    /* missing/malformed */
  }

  const sensa = sensaLevels();
  const now = new Date();
  if (!sensa || !current(sensa.at, now)) return snap;
  const asOf = new Date(sensa.at).toISOString();

  // The bridge has gone quiet and Sensa has read the market since: take VIX too.
  const bridgeQuiet = now.getTime() - written > BRIDGE_QUIET_MS && sensa.at > written;
  if (!snap) {
    if (sensa.vix == null) return null;
    return {
      asof: asOf,
      source: "sensa-market",
      note: "The data bridge has no volatility snapshot, so VIX and VXN are read from Sensa Market. The other gauges need the bridge.",
      inputs: { vix: sensa.vix, vix9d: null, vix3m: null, vvix: null, skew: null, realizedVol20: null, realizedVol30: null, vxn: sensa.vxn },
      live: { vix: asOf, vxn: sensa.vxn != null ? asOf : undefined },
    };
  }
  const inputs = { ...snap.inputs };
  const live: NonNullable<VixSnapshot["live"]> = {};
  if (sensa.vxn != null) {
    inputs.vxn = sensa.vxn;
    live.vxn = asOf;
  }
  if (bridgeQuiet && sensa.vix != null) {
    inputs.vix = sensa.vix;
    live.vix = asOf;
  }
  return live.vxn || live.vix ? { ...snap, inputs, live } : snap;
}
