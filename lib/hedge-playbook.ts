// The Hedge Desk: a standing index-put program, read off four numbers.
//
// The rules come from "How We Protect the Portfolio — Client Hedge Playbook"
// (Nov 30, 2026 release), itself adapted from Hari Krishnan's The Second Leg Down, with
// the numbers its author restated in the "Build Your Own Hedge Desk" prompt (Dec 30, 2026).
// Kept against that prompt on purpose: the yearly cap counts net cost, not gross premium
// (counting gross left nothing to spend in the Oct-Nov 2026 selloff when backtested). The
// playbook is a dial with four settings (Calm, Uneasy, Stressed, Crisis). The
// setting says how much to spend on insurance this quarter, what to buy, the price
// above which a round is skipped, and when a hedge that is paying gets sold.
//
// Everything here is a pure function of the account, the vol indices and (when the
// bridge carries them) the QQQ / SMH put chains. Nothing here places a trade, and
// nothing on the page is a gate anywhere else in the app.
import type { AccountData, ClosedLeap, ClosedSpread, OptionPosition } from "./types";
import { isCashEquivalent } from "./calc";

// ---------------------------------------------------------------------------
// The dial
// ---------------------------------------------------------------------------
export type HedgeSetting = "calm" | "uneasy" | "stressed" | "crisis";
export const SETTINGS: HedgeSetting[] = ["calm", "uneasy", "stressed", "crisis"];
const RANK: Record<HedgeSetting, number> = { calm: 0, uneasy: 1, stressed: 2, crisis: 3 };
export const SETTING_LABEL: Record<HedgeSetting, string> = { calm: "Calm", uneasy: "Uneasy", stressed: "Stressed", crisis: "Crisis" };

/** One box per setting: what the hedge book is doing. */
export const SETTING_DOES: Record<HedgeSetting, { tag: string; lines: string[] }> = {
  calm: { tag: "Cheap: stock up", lines: ["Buy 2–3 month puts, 10–12% below the market", "Spend 1.5–2% of the account this quarter"] },
  uneasy: { tag: "Slight-fear zone", lines: ["Buy put spreads (cheaper, capped puts)", "Spend 1–1.5% of the account this quarter"] },
  stressed: { tag: "Pricey: be choosy", lines: ["Keep the put spreads; trim any hedge that has doubled", "Spend 0.5–1% (up to 2% as catch-up)"] },
  crisis: { tag: "Too expensive to buy", lines: ["Sell the insurance into the spike; buy almost nothing new", "Keep every stock"] },
};

export const SETTING_TONE: Record<HedgeSetting, { chip: string; bar: string; text: string; box: string }> = {
  calm: { chip: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30", bar: "bg-emerald-400", text: "text-emerald-300", box: "bg-emerald-500/10 ring-emerald-500/40" },
  uneasy: { chip: "bg-sky-500/15 text-sky-300 ring-sky-500/30", bar: "bg-sky-400", text: "text-sky-300", box: "bg-sky-500/10 ring-sky-500/40" },
  stressed: { chip: "bg-amber-500/15 text-amber-300 ring-amber-500/30", bar: "bg-amber-400", text: "text-amber-300", box: "bg-amber-500/10 ring-amber-500/40" },
  crisis: { chip: "bg-rose-500/15 text-rose-300 ring-rose-500/30", bar: "bg-rose-400", text: "text-rose-300", box: "bg-rose-500/10 ring-rose-500/40" },
};

export type SignalKey = "vxn" | "vix" | "curve" | "drawdown";
export interface DialSignal {
  key: SignalKey;
  label: string;
  sub: string;
  reading: string; // the number as read, or "no reading"
  setting: HedgeSetting | null; // what this number says on its own
  bands: Record<HedgeSetting, string>;
}

export interface DialInputs {
  vxn: number | null;
  vix: number | null;
  vxFront: number | null; // VIX futures, this month
  vxNext: number | null; // VIX futures, next month
  vix3m: number | null; // stands in for the curve when the futures are not quoted
  drawdown: number | null; // share below the account's best value, 0..1
  last?: string | null; // the last logged setting, which is where a tie leaves the dial
}

export interface Dial {
  setting: HedgeSetting | null;
  signals: DialSignal[];
  read: number; // how many of the four numbers have a reading
  agree: number; // how many read the setting or worse
  tie: [HedgeSetting, HedgeSetting] | null; // two numbers against two: the milder setting, then the worse
  gap: number | null; // VXN − VIX
  techOnly: boolean; // gap over 8: the fear is in tech
  curveSource: "futures" | "proxy" | null;
}

const byVxn = (v: number): HedgeSetting => (v < 22 ? "calm" : v < 25 ? "uneasy" : v <= 35 ? "stressed" : "crisis");
const byVix = (v: number): HedgeSetting => (v < 15 ? "calm" : v < 20 ? "uneasy" : v <= 30 ? "stressed" : "crisis");
const byDrawdown = (d: number): HedgeSetting => (d < 0.05 ? "calm" : d < 0.1 ? "uneasy" : d <= 0.2 ? "stressed" : "crisis");
/** `front` is this month's level, `next` next month's. Normal is next month priced higher. */
function byCurve(front: number, next: number): HedgeSetting {
  if (next / front - 1 >= 0.03) return "calm";
  const inverted = front / next - 1; // how far this month sits above next
  if (inverted >= 0.08) return "crisis";
  if (inverted >= 0.02) return "stressed";
  return "uneasy";
}

const pct1 = (n: number) => `${(Math.abs(n) * 100).toFixed(1)}%`;

/** Set the dial. Each number votes for a setting; the dial sits at the highest
 *  setting that at least two of them reach, so one bad reading never moves it.
 *  When two say one setting and two another, that is a tie and the dial stays at its
 *  last logged setting, held between the two (all four agree it is no milder than one
 *  and no worse than the other). With nothing logged, a tie takes the worse. */
export function readDial(i: DialInputs): Dial {
  const signals: DialSignal[] = [];

  signals.push({
    key: "vxn",
    label: "VXN",
    sub: "Nasdaq fear gauge, the main one",
    reading: i.vxn != null ? i.vxn.toFixed(1) : "no reading",
    setting: i.vxn != null ? byVxn(i.vxn) : null,
    bands: { calm: "under 22", uneasy: "22–25", stressed: "25–35", crisis: "over 35" },
  });
  signals.push({
    key: "vix",
    label: "VIX",
    sub: "whole-market fear gauge, the back-up",
    reading: i.vix != null ? i.vix.toFixed(1) : "no reading",
    setting: i.vix != null ? byVix(i.vix) : null,
    bands: { calm: "under 15", uneasy: "15–20", stressed: "20–30", crisis: "over 30" },
  });

  let curveSource: Dial["curveSource"] = null;
  let front: number | null = null;
  let next: number | null = null;
  if (i.vxFront != null && i.vxNext != null && i.vxFront > 0 && i.vxNext > 0) {
    curveSource = "futures";
    front = i.vxFront;
    next = i.vxNext;
  } else if (i.vix != null && i.vix3m != null && i.vix > 0 && i.vix3m > 0) {
    curveSource = "proxy";
    front = i.vix;
    next = i.vix3m;
  }
  const far = curveSource === "proxy" ? "3-month VIX" : "next month";
  const near = curveSource === "proxy" ? "VIX" : "this month";
  signals.push({
    key: "curve",
    label: "VIX curve",
    sub: curveSource === "proxy" ? "VIX against 3-month VIX, standing in for the futures" : "this month's VIX future against next month's",
    reading:
      front == null || next == null
        ? "no reading"
        : next >= front
          ? `${far} ${pct1(next / front - 1)} higher`
          : `${near} ${pct1(front / next - 1)} higher`,
    setting: front != null && next != null ? byCurve(front, next) : null,
    bands: { calm: "next month higher by 3%+", uneasy: "about flat", stressed: "this month higher by 2–8%", crisis: "this month higher by 8%+" },
  });
  signals.push({
    key: "drawdown",
    label: "Drawdown",
    sub: "how far the account is below its best value",
    reading: i.drawdown != null ? (i.drawdown < 0.0005 ? "at its high" : `${pct1(i.drawdown)} below`) : "no reading",
    setting: i.drawdown != null ? byDrawdown(Math.max(0, i.drawdown)) : null,
    bands: { calm: "under 5%", uneasy: "5–10%", stressed: "10–20%", crisis: "over 20%" },
  });

  const ranks: number[] = [];
  for (const s of signals) if (s.setting) ranks.push(RANK[s.setting]);
  ranks.sort((a, b) => b - a);
  const split = ranks.length === 4 && ranks[0] === ranks[1] && ranks[2] === ranks[3] && ranks[1] !== ranks[2];
  const tie: Dial["tie"] = split ? [SETTINGS[ranks[2]], SETTINGS[ranks[0]]] : null;
  const last = SETTINGS.find((k) => k === i.last);
  const reached = ranks.length === 1 ? ranks[0] : ranks[1];
  const voted = ranks.length === 0 ? null : SETTINGS[split && last ? Math.min(ranks[0], Math.max(ranks[2], RANK[last])) : reached];
  // Crisis is "VXN over 35 plus one more signal": without VXN there, the dial stops at Stressed.
  const vxnSays = signals[0].setting;
  const setting: HedgeSetting | null = voted === "crisis" && vxnSays != null && vxnSays !== "crisis" ? "stressed" : voted;
  const agree = setting ? ranks.filter((r) => r >= RANK[setting]).length : 0;
  const gap = i.vxn != null && i.vix != null ? i.vxn - i.vix : null;
  return { setting, signals, read: ranks.length, agree, tie, gap, techOnly: gap != null && gap > 8, curveSource };
}

// ---------------------------------------------------------------------------
// VXN zones: the cash sheet and the hedge book side by side
// ---------------------------------------------------------------------------
export interface VxnZone {
  lo: number;
  hi: number;
  range: string;
  name: string;
  cash: string;
  setting: HedgeSetting;
  doing: string;
}
export const VXN_ZONES: VxnZone[] = [
  { lo: 0, hi: 15, range: "Under 15", name: "Complacency", cash: "40–50% cash; patient, premium is thin", setting: "calm", doing: "Buying the year's largest batch of cheap 2–3 month puts" },
  { lo: 15, hi: 19, range: "15–19", name: "Grind zone", cash: "30–40% cash; selective entries", setting: "calm", doing: "Still stocking up; a VIX call spread goes on while VIX futures are under 19" },
  { lo: 19, hi: 25, range: "19–25", name: "Slight fear", cash: "20–30% cash; selling puts steadily", setting: "uneasy", doing: "Swapping the nearest puts for put spreads" },
  { lo: 25, hi: 30, range: "25–30", name: "Fear", cash: "10–20% cash; deploying hard", setting: "stressed", doing: "Holding spreads and cashing some in; each new put sold is matched by a hedge already in profit" },
  { lo: 30, hi: 35, range: "30–35", name: "Very fearful", cash: "5–10% cash; heavily invested", setting: "stressed", doing: "The same, with far puts and VIX spreads sold into the spike" },
  { lo: 35, hi: Infinity, range: "Over 35", name: "Extreme fear", cash: "0–5% cash; new cash goes in", setting: "crisis", doing: "Selling the rest of the insurance. Stocks are kept; new short puts wait until a hedge has paid" },
];
export function vxnZone(vxn: number | null): VxnZone | null {
  if (vxn == null) return null;
  return VXN_ZONES.find((z) => vxn >= z.lo && vxn < z.hi) ?? VXN_ZONES[VXN_ZONES.length - 1];
}
/** Ceiling on real exposure, as a share of the account, by the dial's setting. */
export const CEILING: Record<HedgeSetting, number> = { calm: 0.8, uneasy: 0.95, stressed: 1, crisis: 1 };
export function exposureCeiling(setting: HedgeSetting | null): number | null {
  return setting ? CEILING[setting] : null;
}
/** Any one name above this share of the account is pointed out. */
export const POSITION_FLAG = 0.1;

// ---------------------------------------------------------------------------
// The hedge book: index puts, put spreads and VIX call spreads the account owns
// ---------------------------------------------------------------------------
const INDEX_FUNDS = new Set(["QQQ", "QQQM", "SMH", "SOXX", "SPY", "IWM", "DIA", "XLK"]);
const VIX_ROOTS = new Set(["VIX", "VIXW"]);

/** The hedge underlying a symbol stands for ("QQQ", "SMH", "VIX"…), or null. */
export function hedgeSym(symbol: string): string | null {
  const s = symbol.toUpperCase().replace(/^\$/, "").replace(/\.X$/, "");
  if (VIX_ROOTS.has(s)) return "VIX";
  return INDEX_FUNDS.has(s) ? s : null;
}

export type HedgeType = "put" | "put-spread" | "vix-call-spread" | "vix-call";
export type LadderTone = "sell" | "roll" | "hold" | "expire";
export interface HedgeLot {
  id: string;
  type: HedgeType;
  sym: string;
  label: string; // "QQQ 670 put", "SMH 610/580 put spread"
  qty: number;
  sold: number; // contracts of this same hedge already sold since it was bought: see soldAlready
  expiration: string;
  dte: number;
  cost: number; // premium paid, $
  value: number; // worth now, $
  multiple: number | null; // value ÷ cost
  width: number | null; // spreads: $ between the strikes, per share
  widthPct: number | null; // spreads: value as a share of the most it can pay
  longStrike: number; // the bought strike
  shortStrike: number | null; // the sold strike, on a spread
  spot: number | null; // where the underlying trades (the VIX level is not carried here)
  openedAt: string | null;
  action: { tone: LadderTone; text: string; why: string };
  layer?: "long"; // a long-dated hedge: listed and counted as cover, but outside the playbook's budget
}

/** A put bought this many days out or more is a long-dated hedge, not one of the
 *  playbook's (its far puts are bought two to three months out). It keeps its own
 *  exits and stays out of the playbook's budget, the way the backtest ran the two
 *  side by side (run 148). The trader draws the same line (playbook.py). */
export const LONG_DATED_DAYS = 150;
/** The long-dated hedge's exit: the whole lot at this multiple of its cost, or this many
 *  days before expiry. (Three pieces at 2×/2.5×/3× won alone, run 160, and lost beside the
 *  playbook, run 161.) */
export const LONG_DATED_EXIT = { takeProfit: 2.5, closeDte: 60 } as const;

/** Days from the purchase to expiry; with no purchase date, the days left. */
function tenorOf(o: { openedAt?: string | null; expiration: string }, today: Date): number {
  const opened = (o.openedAt ?? "").slice(0, 10);
  const from = opened ? new Date(`${opened}T00:00:00Z`) : null;
  return from && Number.isFinite(from.getTime()) ? daysTo(o.expiration, from) : daysTo(o.expiration, today);
}

const DAY_MS = 86_400_000;
export function daysTo(exp: string, today: Date): number {
  const t = new Date(`${exp}T00:00:00Z`).getTime();
  if (!Number.isFinite(t)) return 0;
  return Math.round((t - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / DAY_MS);
}

/** VIX options settle on a Wednesday morning; the playbook is out by the Friday before. */
function fridayBefore(exp: string): string {
  const d = new Date(`${exp}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return exp;
  do {
    d.setUTCDate(d.getUTCDate() - 1);
  } while (d.getUTCDay() !== 5);
  return d.toISOString().slice(0, 10);
}

const fmtX = (m: number) => `${m.toFixed(1)}×`;
const dayWord = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

interface RawLot {
  type: HedgeType;
  sym: string;
  long: OptionPosition;
  short: OptionPosition | null;
  qty: number;
}
interface LegPair {
  long: OptionPosition;
  short: OptionPosition;
  qty: number;
}

/** Pair each short leg with a long leg of another strike in the same expiration. */
function pairLegs(legs: OptionPosition[]): { pairs: LegPair[]; loose: OptionPosition[] } {
  const groups = new Map<string, OptionPosition[]>();
  for (const o of legs) {
    const k = `${hedgeSym(o.symbol)}|${o.expiration}`;
    const g = groups.get(k);
    if (g) g.push(o);
    else groups.set(k, [o]);
  }
  const pairs: LegPair[] = [];
  const loose: OptionPosition[] = [];
  for (const group of groups.values()) {
    const shorts = group.filter((o) => o.side === "short");
    const longs = group.filter((o) => o.side === "long");
    for (const s of shorts) {
      const li = longs.findIndex((l) => l.strike !== s.strike);
      if (li === -1) continue;
      const [l] = longs.splice(li, 1);
      pairs.push({ long: l, short: s, qty: Math.min(l.qty, s.qty) });
    }
    loose.push(...longs);
  }
  return { pairs, loose };
}

/** The closed trades the hedge book reads to see what has already been sold. */
export interface ClosedTrades {
  longs: ClosedLeap[];
  spreads: ClosedSpread[];
}

const sameStrike = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** Contracts of an open hedge that have already been sold: closed trades in the same
 *  contract (fund, expiry, strikes) since the hedge was bought. The page keeps no memory
 *  of an order, so without this a part-sale rung that has been acted on is asked for
 *  again on what is left: sell half of 7, then half of the 4 that remain. */
function soldAlready(r: RawLot, closed: ClosedTrades | undefined): number {
  if (!closed) return 0;
  const opened = (r.long.openedAt ?? r.short?.openedAt ?? "").slice(0, 10);
  const mine = (c: { symbol: string; optionType: "call" | "put"; expiration: string; closedAt: string }) =>
    hedgeSym(c.symbol) === r.sym &&
    c.optionType === r.long.optionType &&
    (c.expiration ?? "").slice(0, 10) === r.long.expiration.slice(0, 10) &&
    (!opened || (c.closedAt ?? "").slice(0, 10) >= opened);
  const short = r.short;
  if (short) {
    return closed.spreads
      .filter((c) => !c.isCredit && mine(c) && sameStrike(c.longStrike, r.long.strike) && sameStrike(c.shortStrike, short.strike))
      .reduce((s, c) => s + c.contracts, 0);
  }
  return closed.longs.filter((c) => mine(c) && sameStrike(c.strike, r.long.strike)).reduce((s, c) => s + c.contracts, 0);
}

/** Contracts a part-sale rung still asks for. `share` is of the hedge as it was bought
 *  (what is held plus what has been sold), so a rung already acted on is not asked for
 *  twice. Half rounds up (4 of 7) and counts as done one contract short of that (3 of
 *  7), since an odd lot has no exact half. The 30% rungs round down, so the emergency
 *  clip is never cut into. */
export function rungLeft(qty: number, sold: number, share: number): number {
  if (share >= 1) return qty;
  const bought = qty + sold;
  if (share === 0.5) {
    if (sold > 0 && sold >= Math.floor(bought / 2)) return 0;
    return Math.max(0, Math.min(qty, Math.ceil(bought / 2) - sold));
  }
  return Math.max(0, Math.min(qty, Math.floor(bought * share + 1e-9) - sold));
}

/** A part-sale rung that has been acted on in full. */
export const rungDone = (qty: number, sold: number, share: number) => sold > 0 && rungLeft(qty, sold, share) === 0;

const tally = (sold: number, bought: number) => `${sold} of the ${bought} bought`;

function ladder(raw: RawLot, cost: number, value: number, dte: number, vix: number | null, today: Date, sold = 0): HedgeLot["action"] {
  const multiple = cost > 0 ? value / cost : null;
  const bought = raw.qty + sold;
  // Part of it sold, but not yet all a rung asks for: say so beside the order.
  const part = sold > 0 ? ` ${tally(sold, bought)} ${sold === 1 ? "is" : "are"} already sold.` : "";
  const halfDone = rungDone(raw.qty, sold, 0.5);
  const vix40 = vix != null && vix >= 40;
  // "Paying" means worth at least what it cost, the same test the backtest uses.
  const paying = cost > 0 && value >= cost;
  const nearExpiry = (): HedgeLot["action"] =>
    paying
      ? { tone: "roll", text: "Roll it out a month", why: `It is paying with ${dayWord(dte)} left: move to a similar one further out.` }
      : { tone: "expire", text: "Let it expire", why: `${dayWord(dte)} left and worth less than it cost: nothing to roll.` };

  if (raw.type === "put-spread") {
    const width = raw.short ? Math.abs(raw.long.strike - raw.short.strike) * 100 * raw.qty : 0;
    if (vix40) return { tone: "sell", text: "Sell all of it", why: "VIX is at 40 or above. That rule fires whether or not the market has stopped falling." };
    if (width > 0 && value >= 0.8 * width) return { tone: "sell", text: "Sell all of it", why: `It is worth ${Math.round((value / width) * 100)}% of the most it can pay; the last fifth is not worth the wait.` };
    if (multiple != null && multiple >= 2 && !halfDone) return { tone: "sell", text: "Sell half", why: `It is worth ${fmtX(multiple)} what it cost.${part} Sell the rest at 80% of its width or VIX 40.` };
    if (dte <= 10) return nearExpiry();
    if (halfDone) return { tone: "hold", text: "Hold", why: `Half is already sold (${tally(sold, bought)}). Sell the rest at 80% of its width or VIX 40.` };
    return { tone: "hold", text: "Hold", why: "Sell half at 2× cost; sell all at 80% of its width or VIX 40." };
  }
  if (raw.type === "put" && tenorOf(raw.long, today) >= LONG_DATED_DAYS) {
    const x = LONG_DATED_EXIT;
    if (dte <= x.closeDte) return { tone: "sell", text: "Close it", why: `${dayWord(dte)} to expiry: a long-dated hedge is closed ${x.closeDte} days out and bought again only at a new account high.` };
    if (multiple != null && multiple >= x.takeProfit) return { tone: "sell", text: "Sell all of it", why: `It is worth ${fmtX(multiple)} what it cost: a long-dated hedge is sold whole at ${x.takeProfit}× and bought again only at a new account high.` };
    return { tone: "hold", text: "Hold", why: `A long-dated hedge (bought five months out or more), outside the playbook's budget: the whole lot is sold at ${x.takeProfit}× its cost, or closed ${x.closeDte} days before expiry.` };
  }
  if (raw.type === "put") {
    // A floor put (bought 1–2 weeks out, in Crisis) is not a far put: it has no ladder
    // of far-put rungs and is never rolled. The tenor at purchase tells the two apart.
    const opened = (raw.long.openedAt ?? "").slice(0, 10);
    const tenor = opened ? daysTo(raw.long.expiration, new Date(`${opened}T00:00:00Z`)) : null;
    if (tenor != null && tenor <= 21) {
      if (vix40) return { tone: "sell", text: "Sell all of it", why: "VIX is at 40 or above." };
      if (multiple != null && multiple >= 4) return { tone: "sell", text: "Sell all of it", why: `A floor put is sold whole at 4× cost; this one is worth ${fmtX(multiple)}.` };
      if (multiple != null && multiple >= 2 && !halfDone) return { tone: "sell", text: "Sell half", why: `It is worth ${fmtX(multiple)} what it cost.${part} Sell the rest at 4× cost or VIX 40.` };
      if (halfDone) return { tone: "hold", text: "Hold", why: `Half is already sold (${tally(sold, bought)}). Sell the rest at 4× cost or VIX 40; otherwise it runs out.` };
      return { tone: "hold", text: "Hold", why: "A 1–2 week floor put: sell half at 2× cost, all at 4× cost or VIX 40. It is never rolled; otherwise it runs out." };
    }
    if (vix40) return { tone: "sell", text: "The last 40% can go", why: "VIX has reached 40, so the emergency clip is free to sell. From here the exact exit is a judgment call." };
    // With nothing sold yet the rung shows even on a lot too small to split; the brief says so.
    const firstDone = rungDone(raw.qty, sold, 0.3);
    const bothDone = rungDone(raw.qty, sold, 0.6);
    if (multiple != null && multiple >= 4 && !bothDone) return { tone: "sell", text: "Sell down to the last 40%", why: `It is worth ${fmtX(multiple)} what it cost: 30% goes at 2× and another 30% at 4×.${part} The last 40% waits for VIX 40.` };
    if (multiple != null && multiple >= 2 && multiple < 4 && !firstDone) return { tone: "sell", text: "Sell 30%", why: `It is worth ${fmtX(multiple)} what it cost.${part} Another 30% goes at 4×; the last 40% waits for VIX 40.` };
    if (dte <= 10 && !paying) return nearExpiry();
    if (dte <= 30) return { tone: "roll", text: "Roll it", why: `${dayWord(dte)} to expiry and VIX has not reached 40: roll to a similar put further out.` };
    if (bothDone) return { tone: "hold", text: "Hold", why: `The 2× and 4× sales are done (${tally(sold, bought)} sold). The last 40% waits for VIX 40, or is rolled at 30 days to expiry.` };
    if (firstDone) return { tone: "hold", text: "Hold", why: `The first 30% is already sold (${tally(sold, bought)}). Another 30% goes at 4× cost; the last 40% waits for VIX 40, or is rolled at 30 days to expiry.` };
    return { tone: "hold", text: "Hold", why: "Sell 30% at 2× cost and 30% at 4×; the last 40% waits for VIX 40, or is rolled at 30 days to expiry." };
  }
  // VIX call spread, or a lone VIX call run on the same rules.
  const outBy = fridayBefore(raw.long.expiration);
  if (vix40) return { tone: "sell", text: "Sell all of it", why: "VIX is at 40 or above." };
  const vixWidth = raw.short ? Math.abs(raw.long.strike - raw.short.strike) * 100 * raw.qty : 0;
  if (vixWidth > 0 && value >= 0.8 * vixWidth) return { tone: "sell", text: "Sell all of it", why: `It is worth ${Math.round((value / vixWidth) * 100)}% of the most it can pay; the last fifth is not worth the wait.` };
  if (today.toISOString().slice(0, 10) >= outBy) return { tone: "sell", text: "Close it now", why: `VIX options are always closed by the Friday before they settle (${outBy}).` };
  if (multiple != null && multiple >= 2 && !halfDone) return { tone: "sell", text: "Sell half", why: `It is worth ${fmtX(multiple)} what it cost.${part} Sell all at VIX 40; out by ${outBy} either way.` };
  if (dte <= 10 && paying) return { tone: "roll", text: "Roll it out a month", why: `It is paying with ${dayWord(dte)} left: move to a similar one further out, by ${outBy}.` };
  if (halfDone) return { tone: "hold", text: "Hold", why: `Half is already sold (${tally(sold, bought)}). Sell the rest at ${raw.short ? "80% of its width or " : ""}VIX 40; out by ${outBy}, the Friday before it settles.` };
  return { tone: "hold", text: "Hold", why: `Sell half at 2× cost; sell all at ${raw.short ? "80% of its width or " : ""}VIX 40; out by ${outBy}, the Friday before it settles.` };
}

const strikeStr = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Every index-put, put-spread and VIX-call hedge in the account, each with the
 *  rung of the cash-in ladder it is on today. `closed` is the account's closed-trade
 *  history: with it, what has already been sold of a hedge counts toward its rungs. */
export function hedgeBook(data: AccountData, vix: number | null, today: Date = new Date(), closed?: ClosedTrades): HedgeLot[] {
  const raws: RawLot[] = [];
  const opts = data.options.filter((o) => hedgeSym(o.symbol) != null);

  // Puts on the index funds: bought spreads, and puts held on their own.
  const fundPuts = opts.filter((o) => hedgeSym(o.symbol) !== "VIX" && o.optionType === "put");
  const fund = pairLegs(fundPuts.filter((o) => o.kind === "put-spread"));
  for (const p of fund.pairs) {
    // Long strike above the short one is the bought (hedging) spread; the reverse is a sold bull put.
    if (p.long.strike > p.short.strike) raws.push({ type: "put-spread", sym: hedgeSym(p.long.symbol) ?? p.long.symbol, long: p.long, short: p.short, qty: p.qty });
  }
  const lonePuts = fundPuts.filter((x) => x.side === "long" && (x.kind === "leap-put-hedge" || x.kind === "other"));
  for (const o of [...fund.loose, ...lonePuts]) {
    raws.push({ type: "put", sym: hedgeSym(o.symbol) ?? o.symbol, long: o, short: null, qty: o.qty });
  }

  // Calls on VIX: bought call spreads, and calls held on their own.
  const vixCalls = opts.filter((o) => hedgeSym(o.symbol) === "VIX" && o.optionType === "call");
  const vx = pairLegs(vixCalls.filter((o) => o.kind === "call-spread"));
  for (const p of vx.pairs) {
    if (p.long.strike < p.short.strike) raws.push({ type: "vix-call-spread", sym: "VIX", long: p.long, short: p.short, qty: p.qty });
  }
  const loneCalls = vixCalls.filter((x) => x.side === "long" && x.kind !== "call-spread");
  for (const o of [...vx.loose, ...loneCalls]) {
    raws.push({ type: "vix-call", sym: "VIX", long: o, short: null, qty: o.qty });
  }

  const lots = raws.map((r): HedgeLot => {
    const perShareCost = r.long.entryPerShare - (r.short ? r.short.entryPerShare : 0);
    const perShareValue = r.long.mark - (r.short ? r.short.mark : 0);
    const cost = Math.max(0, perShareCost) * 100 * r.qty;
    const value = Math.max(0, perShareValue) * 100 * r.qty;
    const dte = daysTo(r.long.expiration, today);
    const width = r.short ? Math.abs(r.long.strike - r.short.strike) : null;
    const kindWord = r.type === "put" ? "put" : r.type === "put-spread" ? "put spread" : r.type === "vix-call-spread" ? "call spread" : "call";
    const sold = soldAlready(r, closed);
    return {
      id: r.long.id,
      type: r.type,
      sym: r.sym,
      label: `${r.sym} ${strikeStr(r.long.strike)}${r.short ? `/${strikeStr(r.short.strike)}` : ""} ${kindWord}`,
      qty: r.qty,
      sold,
      expiration: r.long.expiration,
      dte,
      cost,
      value,
      multiple: cost > 0 ? value / cost : null,
      width,
      widthPct: width != null && width > 0 ? value / (width * 100 * r.qty) : null,
      longStrike: r.long.strike,
      shortStrike: r.short ? r.short.strike : null,
      spot: r.type === "put" || r.type === "put-spread" ? (r.long.underlyingPrice ?? null) : null,
      openedAt: r.long.openedAt ?? (r.short ? (r.short.openedAt ?? null) : null),
      action: ladder(r, cost, value, dte, vix, today, sold),
      ...(r.type === "put" && tenorOf(r.long, today) >= LONG_DATED_DAYS ? { layer: "long" as const } : {}),
    };
  });
  return lots.sort((a, b) => a.dte - b.dte || a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------------------
// The budget
// ---------------------------------------------------------------------------
/** Share of the account per quarter, by setting. */
export const BUDGET: Record<HedgeSetting, { lo: number; hi: number }> = {
  calm: { lo: 0.015, hi: 0.02 },
  uneasy: { lo: 0.01, hi: 0.015 },
  stressed: { lo: 0.005, hi: 0.01 },
  crisis: { lo: 0, hi: 0.005 },
};
export const CATCH_UP = 0.02; // Stressed, when the hedges owned are worth under 1% of the account
export const YEARLY_CAP = 0.05;
export const BOOK_CAP = 0.03; // premium at risk in the whole book, at any time
/** How a round is cut up: thirds on three Fridays, two halves, small pieces. */
export const CLIPS: Record<HedgeSetting, { n: number; how: string }> = {
  calm: { n: 3, how: "a third on each of three Fridays; extra any week VIX closes under 15" },
  uneasy: { n: 2, how: "two halves, 2–3 days apart" },
  // The Nov 30, 2026 release: any day under the skip line, where the Nov 10 one said "on down days, in small pieces".
  stressed: { n: 2, how: "two halves 2–3 days apart, on any day the crisis spread is under its skip line (a green day is preferred: the same hedge costs less when the market is up); a third piece only on a 3%+ down day or a new low (QQQ, or SMH for the SMH spread, closing below its lowest close since the selloff began)" },
  crisis: { n: 1, how: "a floor put at most, while the other hedges are being sold" },
};

/** Days between two pieces of a round. Calm has none: it waits for the next Friday.
 *  The trader keeps the same gaps (playbook.py). */
export const CLIP_GAP_DAYS: Record<HedgeSetting, number | null> = { calm: null, uneasy: 3, stressed: 2, crisis: null };

export interface ClipWait {
  last: string; // the day the fund's newest hedge was bought
  next: string; // the first day its next piece may go in
}

/** Funds whose next piece has to wait. A round goes in as pieces days apart, and the
 *  page keeps no memory of an order: the purchase date of the newest hedge on a fund
 *  is what says a piece has just gone in. Without this the same piece is offered
 *  again minutes after it was bought, for as long as the quarter has budget left. */
export function clipWaits(setting: HedgeSetting, lots: HedgeLot[], todayIso: string): Record<string, ClipWait> {
  const out: Record<string, ClipWait> = {};
  if (setting === "crisis") return out;
  const last: Record<string, string> = {};
  for (const l of lots) {
    const opened = (l.openedAt ?? "").slice(0, 10);
    if (l.layer === "long" || (l.type !== "put" && l.type !== "put-spread") || !/^\d{4}-\d{2}-\d{2}$/.test(opened)) continue;
    const d = opened > todayIso ? todayIso : opened;
    if (!last[l.sym] || d > last[l.sym]) last[l.sym] = d;
  }
  const gap = CLIP_GAP_DAYS[setting];
  for (const [sym, d] of Object.entries(last)) {
    const t = new Date(`${d}T00:00:00Z`);
    if (gap == null) {
      do {
        t.setUTCDate(t.getUTCDate() + 1);
      } while (t.getUTCDay() !== 5);
    } else {
      t.setUTCDate(t.getUTCDate() + gap);
      while (t.getUTCDay() === 0 || t.getUTCDay() === 6) t.setUTCDate(t.getUTCDate() + 1);
    }
    const next = t.toISOString().slice(0, 10);
    if (next > todayIso) out[sym] = { last: d, next };
  }
  return out;
}

/** A hedge the broker history shows closed this year. */
export interface ClosedHedge {
  id: string;
  label: string; // "QQQ 715/690 put spread"
  qty: number;
  openedAt: string | null; // older records can lack a date
  closedAt: string | null;
  paid: number; // premium paid at the open
  back: number; // what came back at the close (0 when it expired worthless)
  pnl: number;
  counted: boolean; // false once the user has marked it "not a hedge"
}

export interface HedgeSpend {
  quarter: number; // what hedges opened this calendar quarter have cost: see hedgeSpend
  year: number; // …this calendar year, with hedges carried in from the last one
  paidYear: number; // premium paid for hedges opened this year or carried into it, before anything came back
  backYear: number; // what came back from the closed ones among them
  realizedYear: number; // profit or loss on hedges closed this year
  realizedQuarter: number; // …and on those closed this quarter
  wonQuarter: number; // profit on the winners closed this quarter: half of every win goes back in
  undated: number; // open hedges with no open date (counted in the year, not the quarter)
  closed: ClosedHedge[]; // index puts and put spreads opened or closed this year, newest close first
}

/** What hedging has cost this quarter and this year, which is what the quarter's
 *  budget and the 5% yearly cap are measured against.
 *
 *  The cost is the money that is gone or still at risk, not the premium that passed
 *  through:
 *    * a hedge still open counts at the premium paid, since all of it can be lost;
 *    * closed hedges count at what they lost between them, premium paid less what
 *      came back, with the winners netted against the losers and never below zero.
 *  The cap starts again on January 1, but a hedge still open that day is carried into
 *  the new year at its cost, and stays there at its net loss once it is closed.
 *  So hedges bought and sold for about what they cost use almost none of the cap,
 *  and a year of hedges expiring worthless uses all of it.
 *
 *  This is the owner's reading (2026-11-29): "we don't want to spend and lose any
 *  more than 5% yearly". The playbook's own wording budgets premium paid ("about
 *  $5,000 a year ... expect to get $1,500–$2,500 of that back"), which is stricter:
 *  it would count a round trip in full.
 *
 *  A closed trade is picked out by what it is (a put or bought put spread on an
 *  index fund, a call on VIX), not by why it was bought. `notHedges` holds the ids
 *  the user has marked as trades; those are listed but count toward nothing. */
export function hedgeSpend(
  lots: HedgeLot[],
  closedLongs: ClosedLeap[],
  closedSpreads: ClosedSpread[],
  today: Date = new Date(),
  notHedges: ReadonlySet<string> = new Set(),
): HedgeSpend {
  const y = today.getUTCFullYear();
  const yearStart = `${y}-01-01`;
  const qMonth = Math.floor(today.getUTCMonth() / 3) * 3 + 1;
  const quarterStart = `${y}-${String(qMonth).padStart(2, "0")}-01`;
  const out: HedgeSpend = { quarter: 0, year: 0, paidYear: 0, backYear: 0, realizedYear: 0, realizedQuarter: 0, wonQuarter: 0, undated: 0, closed: [] };
  // Premium at risk in open hedges, and the closed hedges' net result (losses
  // positive), each by when the hedge was opened.
  const atRisk = { year: 0, quarter: 0 };
  const lost = { year: 0, quarter: 0 };
  const inQuarter = (openedAt: string | null | undefined) => (openedAt ?? "").slice(0, 10) >= quarterStart;
  for (const l of lots) {
    if (l.layer === "long") continue; // a long-dated hedge is not paid for from the playbook's budget
    if (!l.openedAt) out.undated += 1;
    // Bought this year or carried in from the last one: either way it is this year's risk.
    atRisk.year += l.cost;
    out.paidYear += l.cost;
    if (inQuarter(l.openedAt)) atRisk.quarter += l.cost;
  }
  const isHedge = (symbol: string, optionType: "call" | "put") => {
    const s = hedgeSym(symbol);
    return s != null && (s === "VIX" ? optionType === "call" : optionType === "put");
  };
  const close = (h: Omit<ClosedHedge, "counted">) => {
    const counted = !notHedges.has(h.id);
    const d = (h.closedAt ?? "").slice(0, 10);
    if (d >= yearStart || (h.openedAt ?? "").slice(0, 10) >= yearStart) out.closed.push({ ...h, counted });
    if (!counted) return;
    // A hedge carried over January 1 and closed since stays on this year's count.
    if (!h.openedAt || h.openedAt.slice(0, 10) >= yearStart || d >= yearStart) {
      lost.year -= h.pnl;
      out.paidYear += h.paid;
      out.backYear += h.back;
    }
    if (inQuarter(h.openedAt)) lost.quarter -= h.pnl;
    if (d >= yearStart) out.realizedYear += h.pnl;
    if (d >= quarterStart) {
      out.realizedQuarter += h.pnl;
      out.wonQuarter += Math.max(0, h.pnl);
    }
  };
  for (const c of closedLongs) {
    if (!isHedge(c.symbol, c.optionType)) continue;
    if (c.optionType === "put" && tenorOf(c, today) >= LONG_DATED_DAYS) continue; // a long-dated hedge's round trip
    close({
      id: `long-${c.id}`,
      label: `${hedgeSym(c.symbol)} ${c.strike} ${c.optionType}`,
      qty: c.contracts,
      openedAt: c.openedAt,
      closedAt: c.closedAt,
      paid: c.costBasis,
      back: c.proceeds,
      pnl: c.realizedPnl,
    });
  }
  for (const c of closedSpreads) {
    if (c.isCredit || !isHedge(c.symbol, c.optionType)) continue;
    const paid = Math.abs(c.netOpen);
    close({
      id: `spread-${c.id}`,
      label: `${hedgeSym(c.symbol)} ${c.longStrike}/${c.shortStrike} ${c.optionType} spread`,
      qty: c.contracts,
      openedAt: c.openedAt,
      closedAt: c.closedAt,
      paid,
      back: paid + c.realizedPnl,
      pnl: c.realizedPnl,
    });
  }
  out.year = atRisk.year + Math.max(0, lost.year);
  out.quarter = atRisk.quarter + Math.max(0, lost.quarter);
  out.closed.sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""));
  return out;
}

export interface HedgeBudget {
  quarterLo: number;
  quarterHi: number;
  catchUp: boolean;
  bonus: number; // half of the profit on hedges cashed in this quarter, back into the budget
  spentQuarter: number;
  spentYear: number;
  yearlyCap: number;
  yearRoom: number;
  bookCost: number; // premium paid for the hedges still open
  bookValue: number;
  bookCap: number;
  bookRoom: number;
  room: number; // what can still go in this quarter
  limitedBy: string | null; // which limit sets `room`, when it is not simply the quarter's budget
  clips: number;
  clip: number; // one piece of the round
}

export function hedgeBudget(setting: HedgeSetting, totalValue: number, allLots: HedgeLot[], spend: HedgeSpend): HedgeBudget {
  const total = Math.max(0, totalValue);
  const lots = allLots.filter((l) => l.layer !== "long"); // the playbook's own book
  const bookCost = lots.reduce((s, l) => s + l.cost, 0);
  const bookValue = lots.reduce((s, l) => s + l.value, 0);
  const catchUp = setting === "stressed" && bookValue < 0.01 * total;
  const quarterLo = BUDGET[setting].lo * total;
  const quarterHi = (catchUp ? CATCH_UP : BUDGET[setting].hi) * total;
  const yearlyCap = YEARLY_CAP * total;
  const yearRoom = Math.max(0, yearlyCap - spend.year);
  const bookCap = BOOK_CAP * total;
  const bookRoom = Math.max(0, bookCap - bookCost);
  // Half of every win funds the next round; the other half stays in cash. The
  // yearly cap and the limit on the book still bound what the bonus can buy.
  const bonus = spend.wonQuarter / 2;
  const quarterRoom = Math.max(0, quarterHi + bonus - spend.quarter);
  const room = Math.min(quarterRoom, yearRoom, bookRoom);
  let limitedBy: string | null = null;
  if (room < quarterRoom - 0.5) limitedBy = yearRoom <= bookRoom ? "the yearly cap" : "the 3% limit on the hedge book";
  else if (quarterRoom <= 0.5 && quarterHi > 0) limitedBy = "this quarter's budget, which is spent";
  const clips = CLIPS[setting].n;
  return {
    quarterLo,
    quarterHi,
    catchUp,
    bonus,
    spentQuarter: spend.quarter,
    spentYear: spend.year,
    yearlyCap,
    yearRoom,
    bookCost,
    bookValue,
    bookCap,
    bookRoom,
    room,
    limitedBy,
    clips,
    clip: Math.min(room, quarterHi / clips),
  };
}

// ---------------------------------------------------------------------------
// Real exposure
// ---------------------------------------------------------------------------
/** Funds that move a multiple of their index; inverse funds count against exposure. */
const LEVERAGE: Record<string, number> = {
  TQQQ: 3, SQQQ: -3, SOXL: 3, SOXS: -3, UPRO: 3, SPXL: 3, SPXU: -3, SPXS: -3, TECL: 3, TECS: -3, FNGU: 3, UDOW: 3, SDOW: -3, TNA: 3, TZA: -3,
  QLD: 2, QID: -2, SSO: 2, SDS: -2, USD: 2, NVDL: 2, NVDU: 2, NVDX: 2, TSLL: 2, MSTU: 2, MSTX: 2, CONL: 2, AMDL: 2, PLTU: 2, SMCX: 2, BITX: 2,
  PSQ: -1, SH: -1,
};
export const SOLD_PUT_EQUIV = 0.3; // a sold put with no delta counts as 30% of the stock
export const LEAPS_EQUIV = 0.75; // a LEAPS call with no delta counts as 75%
export const PUT_SPREAD_PER = 45_000; // stock-equivalent from sold puts that one QQQ put spread covers

export interface ExposureItem {
  sym: string;
  kind: "shares" | "leaps" | "sold puts";
  equiv: number; // stock-equivalent dollars
  x: number; // leverage applied to shares; 1 otherwise
}

export interface Exposure {
  shares: number; // shares at their leverage
  sharesPlain: number; // shares at face value
  addOn: number; // what leverage adds on top (negative for inverse funds)
  leaps: number;
  soldPuts: number;
  total: number; // counting leveraged funds at their leverage
  plainTotal: number; // counting every share at face value
  pct: number | null; // total, as a share of the account
  plainPct: number | null;
  items: ExposureItem[]; // per symbol and kind, largest first
  ceiling: number | null;
  over: number; // $ above the ceiling, 0 when under
  leveraged: { sym: string; x: number }[];
  spreadsNeeded: number; // QQQ put spreads the sold puts call for: one per full $45,000
  spreadsHeld: number; // QQQ put-spread contracts in the book
  spreadsOther: number; // put-spread contracts on the other funds (SMH…)
}

const usableDelta = (d: number | null | undefined, fallback: number) => (d != null && Number.isFinite(d) && Math.abs(d) > 0.005 ? Math.min(1, Math.abs(d)) : fallback);

/** What the account behaves like in stock terms: shares, plus what the LEAPS calls
 *  and the sold puts act like. The hedges themselves are not netted off. */
export function realExposure(data: AccountData, ceiling: number | null, lots: HedgeLot[]): Exposure {
  const leveraged: { sym: string; x: number }[] = [];
  const byKey = new Map<string, ExposureItem>();
  const add = (sym: string, kind: ExposureItem["kind"], equiv: number, x = 1) => {
    const k = `${sym}|${kind}`;
    const cur = byKey.get(k);
    if (cur) cur.equiv += equiv;
    else byKey.set(k, { sym, kind, equiv, x });
  };
  let shares = 0;
  let sharesPlain = 0;
  for (const e of data.equities) {
    if (isCashEquivalent(e.symbol)) continue;
    const sym = e.symbol.toUpperCase();
    const x = LEVERAGE[sym] ?? 1;
    if (x !== 1 && !leveraged.some((l) => l.sym === sym)) leveraged.push({ sym, x });
    sharesPlain += e.qty * e.price;
    shares += e.qty * e.price * x;
    add(sym, "shares", e.qty * e.price * x, x);
  }
  let leaps = 0;
  let soldPuts = 0;
  for (const o of data.options) {
    const spot = o.underlyingPrice ?? o.strike;
    if (o.kind === "leap-call" && o.side === "long") {
      const equiv = usableDelta(o.delta, LEAPS_EQUIV) * 100 * spot * o.qty;
      leaps += equiv;
      add(o.symbol.toUpperCase(), "leaps", equiv);
    } else if (o.kind === "csp" && o.side === "short") {
      const equiv = usableDelta(o.delta, SOLD_PUT_EQUIV) * 100 * spot * o.qty;
      soldPuts += equiv;
      add(o.symbol.toUpperCase(), "sold puts", equiv);
    }
  }
  const total = shares + leaps + soldPuts;
  const plainTotal = sharesPlain + leaps + soldPuts;
  const value = data.summary.totalValue;
  const pct = value > 0 ? total / value : null;
  const over = ceiling != null && value > 0 ? Math.max(0, total - ceiling * value) : 0;
  return {
    shares,
    sharesPlain,
    addOn: shares - sharesPlain,
    leaps,
    soldPuts,
    total,
    plainTotal,
    pct,
    plainPct: value > 0 ? plainTotal / value : null,
    items: [...byKey.values()].sort((a, b) => Math.abs(b.equiv) - Math.abs(a.equiv)),
    ceiling,
    over,
    leveraged,
    spreadsNeeded: Math.floor(soldPuts / PUT_SPREAD_PER),
    spreadsHeld: lots.filter((l) => l.type === "put-spread" && (l.sym === "QQQ" || l.sym === "QQQM")).reduce((s, l) => s + l.qty, 0),
    spreadsOther: lots.filter((l) => l.type === "put-spread" && l.sym !== "QQQ" && l.sym !== "QQQM").reduce((s, l) => s + l.qty, 0),
  };
}

/** Account-level reasons to sell, on top of each hedge's own rung. */
export function bookFlags(allLots: HedgeLot[], totalValue: number, high: number): string[] {
  const lots = allLots.filter((l) => l.layer !== "long"); // these rules are the playbook's, for its own book
  const flags: string[] = [];
  const gain = lots.reduce((s, l) => s + (l.value - l.cost), 0);
  if (gain <= 0 || totalValue <= 0) return flags;
  const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const share = (n: number) => `${(n * 100).toFixed(1)}%`;
  // `gain` is unrealized: what the hedges still open are worth today, less what was
  // paid for them. Hedges already closed are not in it.
  const paid = lots.reduce((s, l) => s + l.cost, 0);
  const worth = lots.reduce((s, l) => s + l.value, 0);
  const profit = `Unrealized profit on your open hedges is ${usd(gain)}: they cost ${usd(paid)} and are worth ${usd(worth)} today.`;
  const spreads = lots.filter((l) => l.type === "put-spread");
  // A spread whose half is already sold has nothing more to give to this rule.
  const due = spreads.map((l) => ({ l, n: rungLeft(l.qty, l.sold, 0.5) })).filter((d) => d.n > 0);
  if (gain >= 0.025 * totalValue && due.length) {
    // Say how much, and which spreads, so the rule reads as an instruction and not a riddle.
    const halves = due.map(({ l, n }) => `${n} of ${l.qty} ${l.label}${l.qty === 1 ? "" : "s"}`).join("; ");
    const done = spreads.length - due.length;
    const left = done ? ` ${done === 1 ? "One spread has" : `${done} spreads have`} already had half sold and ${done === 1 ? "is" : "are"} left as ${done === 1 ? "it is" : "they are"}.` : "";
    flags.push(
      `${profit} That is ${share(gain / totalValue)} of the ${usd(totalValue)} account. At 2.5% or more the playbook takes some of that profit: sell half of every put spread, including any that has not doubled on its own. That is ${halves}.${left} A spread already marked "Sell all of it" follows that instead.`,
    );
  }
  const loss = high - totalValue;
  if (loss > 0.02 * high && gain >= 0.25 * loss) {
    flags.push(
      `${profit} The account is ${usd(loss)} below its high, so that profit makes back ${share(gain / loss)} of the drop. Once it makes back a quarter, the playbook sells half of the whole hedge book and keeps the other half on.`,
    );
  }
  return flags;
}

/** How much is hedged, in the measures the playbook itself uses. It sizes hedges by
 *  what they cost as a share of the account, never as a share of the stock they
 *  cover, so there is no single "percent hedged". */
export interface HedgeCover {
  count: number;
  paid: number; // premium paid for the hedges on
  value: number; // what they are worth now
  paidPct: number | null; // paid, as a share of the account
  capped: number; // the most the spreads can pay: every one at its full width
  openEnded: number; // plain puts and lone VIX calls, which have no cap on what they pay
  protects: number; // shares and sold puts in stock terms: what the playbook hedges (it leaves the LEAPS out)
  gain: number; // value less paid
  drop: number; // dollars the account is below its high
  dropCovered: number | null; // gain as a share of the drop
  crashPays: number; // what the hedges are worth at expiry after a CRASH_FALL drop, with VIX at CRASH_VIX
  crashLoss: number; // what real exposure loses in that drop
  protectedPct: number | null; // crashPays as a share of crashLoss, capped at 1
}

/** The drop the "protected" figure assumes: 20%, the crisis spread's lower strike,
 *  with VIX at 40, the level the exit rules key on. */
export const CRASH_FALL = 0.2;
export const CRASH_VIX = 40;

/** What one hedge pays at expiry in that drop. Intrinsic value only, so it leaves
 *  out the extra a hedge is worth while fear is high and time remains. */
function crashPayoff(l: HedgeLot): number {
  const put = (strike: number | null, at: number) => (strike != null ? Math.max(0, strike - at) : 0);
  const call = (strike: number | null, at: number) => (strike != null ? Math.max(0, at - strike) : 0);
  if (l.type === "vix-call" || l.type === "vix-call-spread") return (call(l.longStrike, CRASH_VIX) - call(l.shortStrike, CRASH_VIX)) * 100 * l.qty;
  if (l.spot == null) return 0;
  const at = l.spot * (1 - CRASH_FALL);
  return Math.max(0, put(l.longStrike, at) - put(l.shortStrike, at)) * 100 * l.qty;
}

export function hedgeCover(lots: HedgeLot[], exposure: Exposure, totalValue: number, high: number): HedgeCover {
  const paid = lots.reduce((s, l) => s + l.cost, 0);
  const value = lots.reduce((s, l) => s + l.value, 0);
  const drop = Math.max(0, high - totalValue);
  const gain = value - paid;
  const crashPays = lots.reduce((s, l) => s + crashPayoff(l), 0);
  const crashLoss = Math.max(0, exposure.total) * CRASH_FALL;
  return {
    count: lots.length,
    paid,
    value,
    paidPct: totalValue > 0 ? paid / totalValue : null,
    capped: lots.reduce((s, l) => s + (l.width != null ? l.width * 100 * l.qty : 0), 0),
    openEnded: lots.filter((l) => l.width == null).length,
    protects: Math.max(0, exposure.shares + exposure.soldPuts),
    gain,
    drop,
    dropCovered: drop > 0 ? Math.max(0, gain) / drop : null,
    crashPays,
    crashLoss,
    protectedPct: crashLoss > 0 ? Math.min(1, crashPays / crashLoss) : null,
  };
}

// ---------------------------------------------------------------------------
// What to buy
// ---------------------------------------------------------------------------
export interface DeskPut {
  exp: string;
  dte: number;
  strike: number;
  bid: number;
  ask: number;
}
export interface DeskChain {
  sym: string;
  price: number;
  puts: DeskPut[];
}

export interface PlanQuote {
  exp: string;
  dte: number;
  longStrike: number;
  shortStrike: number | null;
  price: number; // the limit: mid plus a third of the bid-ask spread (per share)
  ok: boolean; // at or under the skip line
  contracts: number; // what the line's budget buys at that price
  cost: number;
}

export interface PlanLine {
  key: string;
  layer: "main" | "crash" | "floor";
  sym: "QQQ" | "SMH" | "VIX";
  title: string;
  shape: string; // expiry and strikes, in words
  strikes: string | null; // the strikes in dollars at today's price
  skip: string; // the skip line, in words
  maxPrice: number | null; // the skip line in $ per share
  budget: number | null; // $ of this clip aimed at the line
  contractsAtMax: number | null; // what that buys if the hedge costs the full skip line
  blocked: string | null; // a condition that is not met, in words
  quote: PlanQuote | null; // priced from the chain, when the bridge carries it
}

export interface PlanInputs {
  setting: HedgeSetting;
  spots: { QQQ: number | null; SMH: number | null };
  chains: { QQQ?: DeskChain | null; SMH?: DeskChain | null };
  gap: number | null;
  vixFuture: number | null; // this month's VIX future; null when not quoted
  clip: number; // $ for this piece of the round
  today?: Date;
}

const money0 = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const midOf = (p: DeskPut) => (p.bid + p.ask) / 2;
const buyLimit = (p: DeskPut) => midOf(p) + (p.ask - p.bid) / 3;
const sellLimit = (p: DeskPut) => midOf(p) - (p.ask - p.bid) / 3;

interface ExpiryPick {
  exp: string;
  dte: number;
  puts: DeskPut[];
}

/** The expiration inside a window that sits closest to its middle, with its puts. */
function expiryIn(chain: DeskChain, lo: number, hi: number, today: Date): ExpiryPick | null {
  const byExp = new Map<string, DeskPut[]>();
  for (const p of chain.puts) {
    if (!(p.ask > 0) || p.bid < 0) continue;
    const d = daysTo(p.exp, today);
    if (d < lo || d > hi) continue;
    const g = byExp.get(p.exp);
    if (g) g.push(p);
    else byExp.set(p.exp, [p]);
  }
  const want = (lo + hi) / 2;
  let best: ExpiryPick | null = null;
  for (const [exp, puts] of byExp.entries()) {
    const dte = daysTo(exp, today);
    if (best == null || Math.abs(dte - want) < Math.abs(best.dte - want)) best = { exp, dte, puts };
  }
  return best;
}

function nearest(puts: DeskPut[], strike: number): DeskPut | null {
  let best: DeskPut | null = null;
  for (const p of puts) {
    if (best == null || Math.abs(p.strike - strike) < Math.abs(best.strike - strike)) best = p;
  }
  return best;
}

// ---------------------------------------------------------------------------
// What a hedge is rolled to
// ---------------------------------------------------------------------------
export interface RollTarget {
  exp: string; // the expiration to move to
  dte: number;
  longStrike: number;
  shortStrike: number | null;
  price: number | null; // the buy limit for the new position, per share; null with no chain to price it
  net: number | null; // that price less what the old hedge is worth, per share: what the roll costs
}

/** Where a hedge on the "roll" rung goes. The playbook rolls a paying spread "to a
 *  similar one further out", a month out, and a far put (bought two to three months
 *  out and rolled each quarter) to "a similar put further out". So: the same
 *  strikes, one month past the current expiry for a spread, about a quarter out for
 *  a far put. With a chain, the listed expiration nearest that date is used and the
 *  move is priced; without one, the date and strikes still hold. */
export function rollTarget(l: HedgeLot, chain: DeskChain | null | undefined, today: Date = new Date()): RollTarget | null {
  if (l.type !== "put" && l.type !== "put-spread") return null; // VIX hedges are closed before they settle, not rolled
  const wantDte = l.type === "put-spread" ? l.dte + 30 : Math.max(l.dte + 45, 90);
  const each = l.qty > 0 ? l.value / (100 * l.qty) : 0;
  if (chain) {
    const byExp = new Map<string, DeskPut[]>();
    for (const p of chain.puts) {
      if (!(p.ask > 0)) continue;
      const g = byExp.get(p.exp);
      if (g) g.push(p);
      else byExp.set(p.exp, [p]);
    }
    let best: { exp: string; dte: number; puts: DeskPut[] } | null = null;
    for (const [exp, puts] of byExp.entries()) {
      const dte = daysTo(exp, today);
      if (dte < l.dte + 14) continue; // it has to be a real move out
      if (best == null || Math.abs(dte - wantDte) < Math.abs(best.dte - wantDte)) best = { exp, dte, puts };
    }
    if (best) {
      const long = nearest(best.puts, l.longStrike);
      const short = l.shortStrike != null ? nearest(best.puts, l.shortStrike) : null;
      if (long && (l.shortStrike == null || (short != null && short.strike < long.strike))) {
        const price = buyLimit(long) - (short ? sellLimit(short) : 0);
        if (price > 0) return { exp: best.exp, dte: best.dte, longStrike: long.strike, shortStrike: short ? short.strike : null, price, net: price - each };
      }
    }
  }
  const from = new Date(`${l.expiration}T00:00:00Z`).getTime();
  const exp = new Date((Number.isFinite(from) ? from : today.getTime()) + (wantDte - l.dte) * DAY_MS).toISOString().slice(0, 10);
  return { exp, dte: wantDte, longStrike: l.longStrike, shortStrike: l.shortStrike, price: null, net: null };
}

/** The roll as an instruction: what to move to, and what the move costs. */
export function rollWords(l: HedgeLot, t: RollTarget): string {
  const d = new Date(`${t.exp}T00:00:00Z`);
  const when = Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : t.exp;
  const strikes = t.shortStrike != null ? `${strikeStr(t.longStrike)}/${strikeStr(t.shortStrike)} put spread` : `${strikeStr(t.longStrike)} put`;
  if (t.price == null || t.net == null) {
    return `Roll to the ${l.sym} ${strikes} expiring about ${when}: the same strikes, further out. There is no option chain here to price it, so ask your broker to quote the roll as one order.`;
  }
  const each = l.qty > 0 ? l.value / (100 * l.qty) : 0;
  const total = `$${Math.round(Math.abs(t.net) * 100 * l.qty).toLocaleString("en-US")}`;
  return `Roll to the ${l.sym} ${strikes} expiring ${when} (${t.dte} days out): sell this one at about $${each.toFixed(2)} and buy that one at a $${t.price.toFixed(2)} limit, a net ${t.net >= 0 ? "debit" : "credit"} of about $${Math.abs(t.net).toFixed(2)} a share, ${total} for ${l.qty === 1 ? "the one contract" : `all ${l.qty}`}.`;
}

interface Shape {
  sym: "QQQ" | "SMH";
  layer: PlanLine["layer"];
  key: string;
  title: string;
  dte: [number, number];
  when: string;
  long: [number, number]; // bought strike, as shares of the price: the range the playbook gives
  short: number | null; // sold strike, as a share of the price
  maxPct: number | null; // skip line as a share of the price
  maxAbs: number | null; // …and in dollars, when the playbook gives one
  weight: number; // share of the clip
  perWeek?: boolean; // the skip line is per week to expiry (floor puts)
}

const below = (f: number) => `${Math.round((1 - f) * 100)}%`;

function priceLine(s: Shape, i: PlanInputs, today: Date): PlanLine {
  const spot = i.spots[s.sym];
  const longMid = (s.long[0] + s.long[1]) / 2;
  const oneStrike = s.long[0] === s.long[1];
  const shape =
    s.short == null
      ? `${s.when}, ${oneStrike ? below(s.long[0]) : `${below(s.long[1])}–${below(s.long[0])}`} below the market`
      : `${s.when}: buy a put ${below(longMid)} below the market, sell one ${below(s.short)} below`;
  let maxPrice: number | null = null;
  if (spot != null && s.maxPct != null) maxPrice = spot * s.maxPct;
  if (s.maxAbs != null) maxPrice = maxPrice == null ? s.maxAbs : Math.min(maxPrice, s.maxAbs);
  const skipParts: string[] = [];
  if (s.maxPct != null) skipParts.push(`${(s.maxPct * 100).toFixed(1)}% of ${s.sym}'s price${s.perWeek ? " for each week it runs" : ""}`);
  if (s.maxAbs != null) skipParts.push(`$${s.maxAbs}`);
  const budget = i.clip > 0 ? i.clip * s.weight : 0;
  let strikes: string | null = null;
  if (spot != null) {
    if (s.short != null) strikes = `buy near ${money0(spot * longMid)}, sell near ${money0(spot * s.short)}`;
    else if (oneStrike) strikes = `about ${money0(spot * s.long[0])}`;
    else strikes = `${money0(spot * s.long[0])}–${money0(spot * s.long[1])}`;
  }
  const line: PlanLine = {
    key: s.key,
    layer: s.layer,
    sym: s.sym,
    title: s.title,
    shape,
    strikes,
    skip: skipParts.length ? `over ${skipParts.join(" or ")}` : "no skip line given",
    maxPrice,
    budget,
    contractsAtMax: maxPrice != null && maxPrice > 0 ? Math.floor(budget / (maxPrice * 100)) : null,
    blocked: null,
    quote: null,
  };
  const chain = i.chains[s.sym];
  if (chain && chain.price > 0) {
    const e = expiryIn(chain, s.dte[0], s.dte[1], today);
    const long = e ? nearest(e.puts, chain.price * longMid) : null;
    const short = e && s.short != null ? nearest(e.puts, chain.price * s.short) : null;
    const shaped = s.short == null || (short != null && long != null && short.strike < long.strike);
    if (e && long && shaped) {
      const price = buyLimit(long) - (short ? sellLimit(short) : 0);
      const weeks = s.perWeek ? Math.max(1, e.dte / 7) : 1;
      const cap = s.maxPct != null ? chain.price * s.maxPct * weeks : null;
      const limit = s.maxAbs != null ? (cap == null ? s.maxAbs : Math.min(cap, s.maxAbs)) : cap;
      if (price > 0) {
        if (s.perWeek && limit != null) line.maxPrice = limit; // the line for the expiration picked
        const contracts = Math.floor(budget / (price * 100));
        line.quote = {
          exp: e.exp,
          dte: e.dte,
          longStrike: long.strike,
          shortStrike: short ? short.strike : null,
          price,
          ok: limit == null || price <= limit,
          contracts,
          cost: contracts * price * 100,
        };
      }
    }
  }
  return line;
}

function vixLine(key: string, title: string, shape: string, max: number | null, blocked: string | null): PlanLine {
  return {
    key,
    layer: "crash",
    sym: "VIX",
    title,
    shape,
    strikes: null,
    skip: max != null ? `over $${max.toFixed(2)}` : "no skip line given",
    maxPrice: max,
    budget: null,
    contractsAtMax: null,
    blocked,
    quote: null,
  };
}

export interface HedgePlan {
  lines: PlanLine[];
  smhShare: number; // share of the dollars that goes to SMH
  notes: string[];
}

const FAR_SHARE = 0.3; // of an Uneasy piece, for the far QQQ put (the split the backtest used; the playbook gives none)
const SPREAD_MAX = 16; // $ a share: no put spread is bought for more, whatever its percentage line says

/** The standard hedge for the setting, priced where the bridge carries the chain. */
export function hedgePlan(i: PlanInputs): HedgePlan {
  const today = i.today ?? new Date();
  const smhShare = i.gap != null && i.gap > 8 ? 0.4 : 0.5;
  const w = { QQQ: 1 - smhShare, SMH: smhShare };
  const fut = i.vixFuture;
  const lines: PlanLine[] = [];
  const notes: string[] = [];
  // Tech-only: the fear is in tech, where a VIX hedge may not pay, so no VIX products on any setting.
  const tech = i.gap != null && i.gap > 8 ? `the VXN − VIX gap is ${i.gap.toFixed(1)}, over 8: the fear is in tech, where a VIX hedge may not pay` : null;

  if (i.setting === "calm") {
    lines.push(priceLine({ sym: "QQQ", layer: "main", key: "calm-qqq", title: "QQQ puts", dte: [58, 95], when: "2–3 months out", long: [0.88, 0.9], short: null, maxPct: 0.014, maxAbs: null, weight: w.QQQ }, i, today));
    lines.push(priceLine({ sym: "SMH", layer: "main", key: "calm-smh", title: "SMH puts", dte: [58, 95], when: "2–3 months out", long: [0.82, 0.85], short: null, maxPct: 0.028, maxAbs: null, weight: w.SMH }, i, today));
    lines.push(vixLine("calm-vix", "VIX 20/35 call spread", "the crash hedge, while VIX futures are under 19", 1.5, tech ?? (fut == null ? "check that VIX futures are under 19" : fut >= 19 ? `VIX futures are at ${fut.toFixed(1)}, not under 19` : null)));
    notes.push("These far puts are rolled each quarter and never fully sold: the last 40% is the emergency clip.");
  } else if (i.setting === "uneasy") {
    lines.push(priceLine({ sym: "QQQ", layer: "main", key: "uneasy-qqq", title: "QQQ put spread", dte: [42, 56], when: "6–8 weeks out", long: [0.99, 0.99], short: 0.93, maxPct: 0.021, maxAbs: SPREAD_MAX, weight: w.QQQ * (1 - FAR_SHARE) }, i, today));
    lines.push(priceLine({ sym: "SMH", layer: "main", key: "uneasy-smh", title: "SMH put spread", dte: [42, 56], when: "6–8 weeks out", long: [0.99, 0.99], short: 0.86, maxPct: 0.042, maxAbs: SPREAD_MAX, weight: w.SMH * (1 - FAR_SHARE) }, i, today));
    lines.push(priceLine({ sym: "QQQ", layer: "crash", key: "uneasy-far", title: "One far QQQ put", dte: [50, 80], when: "about 2 months out", long: [0.88, 0.88], short: null, maxPct: 0.014, maxAbs: null, weight: FAR_SHARE }, i, today));
    lines.push(vixLine("uneasy-crash", "VIX 25/45 call spread", "the crash hedge, while the tech-only flag is off", 2.25, i.gap == null ? "check that the VXN − VIX gap is not over 8" : tech));
    notes.push("Never buy on a day VIX or VXN is up more than 15%.");
  } else if (i.setting === "stressed") {
    lines.push(priceLine({ sym: "QQQ", layer: "main", key: "stressed-qqq", title: "QQQ crisis spread", dte: [42, 70], when: "6–10 weeks out", long: [0.9, 0.9], short: 0.8, maxPct: 0.008, maxAbs: SPREAD_MAX, weight: w.QQQ }, i, today));
    lines.push(priceLine({ sym: "SMH", layer: "main", key: "stressed-smh", title: "SMH crisis spread", dte: [42, 70], when: "6–10 weeks out", long: [0.9, 0.9], short: 0.8, maxPct: 0.016, maxAbs: SPREAD_MAX, weight: w.SMH }, i, today));
    notes.push("Keep the put spreads already on and the last 40% of the far puts bought in Calm. New money goes only into crisis spreads.");
    notes.push("Every new put sold now is paired with a hedge that is already in profit.");
  } else {
    lines.push(priceLine({ sym: "QQQ", layer: "floor", key: "crisis-qqq", title: "QQQ floor put", dte: [5, 16], when: "1–2 weeks out", long: [0.95, 0.97], short: null, maxPct: 0.01, maxAbs: null, weight: w.QQQ, perWeek: true }, i, today));
    lines.push(priceLine({ sym: "SMH", layer: "floor", key: "crisis-smh", title: "SMH floor put", dte: [5, 16], when: "1–2 weeks out", long: [0.95, 0.97], short: null, maxPct: 0.01, maxAbs: null, weight: w.SMH, perWeek: true }, i, today));
    notes.push("Nothing else is bought. The floor put only covers the days the other hedges are being sold.");
    notes.push("New cash goes to work per the cash sheet; stocks are kept; new short puts wait until a hedge has paid.");
  }
  return { lines, smhShare, notes };
}
