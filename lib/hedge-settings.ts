// What the user sets by hand on the Hedge Desk, kept in data/hedge-settings.json:
//   * a high-water mark per account, for when the account's true peak predates
//     the value history the bridge has recorded;
//   * this month's and next month's VIX futures, for installs with no feed for
//     them. A hand entry goes stale: after MANUAL_VX_DAYS it is ignored;
//   * the closed index-put trades the user has marked "not a hedge", so they stop
//     counting toward the hedge budget.
// Nothing here is secret. Server-only.
import fs from "node:fs";
import path from "node:path";

const FILE = path.join(process.cwd(), "data", "hedge-settings.json");
export const MANUAL_VX_DAYS = 4;

export interface ManualVx {
  front: number;
  next: number;
  at: string; // when it was entered
}
export interface HedgeSettings {
  highWater?: Record<string, number>; // account id -> dollars
  vx?: ManualVx | null;
  notHedges?: Record<string, string[]>; // account id -> closed trades the user says were not hedges
}

export function readHedgeSettings(): HedgeSettings {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, "utf8")) as HedgeSettings;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function save(next: HedgeSettings): void {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, FILE);
}

/** The hand-entered futures pair while it is still fresh, else null. */
export function freshManualVx(s: HedgeSettings, now: number = Date.now()): ManualVx | null {
  const vx = s.vx;
  if (!vx || !(vx.front > 0) || !(vx.next > 0)) return null;
  const t = Date.parse(vx.at);
  return Number.isFinite(t) && now - t <= MANUAL_VX_DAYS * 86_400_000 ? vx : null;
}

/** Set or clear (null) one account's high-water mark. */
export function setHighWater(accountId: string, value: number | null): void {
  const s = readHedgeSettings();
  const marks: Record<string, number> = { ...(s.highWater ?? {}) };
  if (value == null) delete marks[accountId];
  else marks[accountId] = value;
  save({ ...s, highWater: marks });
}

/** Mark a closed trade as not a hedge (true), or count it again (false). */
export function setNotHedge(accountId: string, hedgeId: string, excluded: boolean): void {
  const s = readHedgeSettings();
  const all: Record<string, string[]> = { ...(s.notHedges ?? {}) };
  const ids = new Set(all[accountId] ?? []);
  if (excluded) ids.add(hedgeId);
  else ids.delete(hedgeId);
  if (ids.size) all[accountId] = [...ids].slice(-500);
  else delete all[accountId];
  save({ ...s, notHedges: all });
}

/** Set or clear (null) the hand-entered VIX futures. */
export function setManualVx(pair: { front: number; next: number } | null): void {
  const s = readHedgeSettings();
  save({ ...s, vx: pair ? { front: pair.front, next: pair.next, at: new Date().toISOString() } : null });
}
