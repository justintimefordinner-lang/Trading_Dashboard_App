// The rules behind the Taxes page. Pure: positions, closed trades and company
// data in, rows out.
//
//   * losses: open positions under water, which closing by Dec 31 would realize,
//     with what to watch before closing each one (wash sales, a call written on
//     the shares, a hedge going away);
//   * redeploy: approved names not held anywhere that are well off their high
//     and score well as businesses (lib/quality.ts).
//
// A wash sale reaches 30 days either side of the sale and across every account
// the person owns, so both lists are checked against all accounts, not just the
// one on screen. An estimate to plan with, not a tax form.
import { equityPnl, isCashEquivalent, isCashSettledIndex, longTermDate, optionPnl } from "./calc";
import { isCyclical, scoreCompany, type Fundamentals, type QualityScore } from "./quality";
import { buildSpreads } from "./spread";
import type { Equity, OptionPosition } from "./types";

export const WASH_DAYS = 30;
export const MIN_OFF_HIGH = 0.2; // at least 20% below the 52-week high
export const MIN_SCORE = 65; // B or better
const MIN_LOSS = 50; // smaller than this is not worth the fees

export interface AccountPositions {
  equities: Equity[];
  options: OptionPosition[];
}

export interface LossRow {
  id: string;
  symbol: string;
  title: string;
  account?: string;
  loss: number; // positive $
  lossPct: number | null; // of what was paid; null where that has no meaning (short options)
  term: "short" | "long" | null; // null = open date not known
  hedge: boolean;
  sold: boolean; // an option that was sold to open
  note: string | null; // worth knowing, nothing to act on
  warnings: string[]; // to settle before closing
}

export interface RedeployRow {
  symbol: string;
  name: string | null;
  sector: string | null;
  price: number;
  quality: QualityScore;
  offHigh: number; // 0.59 = 59% below
  toTarget: number | null;
  targetLowPct: number | null;
  targetHighPct: number | null;
  analysts: number | null;
  vs200: number | null; // above (+) or below (-) the 200-day average
  fromLow: number | null;
  beta: number | null;
  earnings: string | null; // next report, ISO
  putCash: number; // about what one put struck at the price would set aside
  cyclical: boolean; // profits swing with the cycle, so the score can flatter a peak
  soldAtLoss: string | null; // ISO date of a loss on this name inside the wash-sale window
}

/** A closed trade, reduced to what this page needs. */
export interface ClosedTrade {
  symbol: string;
  pnl: number;
  openedAt: string;
  closedAt: string;
}

const DAY = 86_400_000;
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const md = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const mdy = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Weekdays from today to Dec 31, counting today and leaving out Christmas as the market observes it. */
export function tradingDaysLeft(today: string): number {
  const year = today.slice(0, 4);
  const xmasDow = new Date(`${year}-12-25T00:00:00Z`).getUTCDay();
  const xmas = xmasDow === 6 ? `${year}-12-24` : xmasDow === 0 ? `${year}-12-26` : `${year}-12-25`;
  let n = 0;
  for (let d = today; d <= `${year}-12-31`; d = addDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6 && d !== xmas) n++;
  }
  return n;
}

export function openLosses(view: AccountPositions, all: AccountPositions[], closed: ClosedTrade[], today: string): { rows: LossRow[]; indexSkipped: boolean } {
  const allOptions = all.flatMap((a) => a.options);
  const since = addDays(today, -WASH_DAYS);
  const yearEnd = `${today.slice(0, 4)}-12-31`;
  const strike = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

  // Something on the same name bought (or a put sold) inside the window, other
  // than the position itself: closing at a loss now could be a wash sale.
  // A hedge is a bought put, so only other bought puts replace it; anything else
  // is replaced by shares, bought calls or sold puts.
  const recentBuy = (symbol: string, own: Set<string>, hedge: boolean): string | null => {
    const replaces = (o: OptionPosition) =>
      hedge ? o.side === "long" && o.optionType === "put" : (o.side === "long" && o.optionType === "call") || (o.side === "short" && o.optionType === "put");
    const opt = allOptions.find((o) => o.symbol === symbol && !own.has(o.id) && o.openedAt && o.openedAt.slice(0, 10) >= since && replaces(o));
    if (opt?.openedAt) return `You opened another ${symbol} position on ${md(opt.openedAt)}, inside 30 days: some of this loss may be a wash sale.`;
    if (hedge) return null;
    const trade = closed.find((c) => c.symbol === symbol && c.openedAt.slice(0, 10) >= since);
    return trade ? `You also opened and closed ${symbol} since ${md(trade.openedAt)}, inside 30 days: some of this loss may be a wash sale.` : null;
  };

  const rows: LossRow[] = [];
  for (const e of view.equities) {
    if (isCashEquivalent(e.symbol) || !(e.avgCost > 0)) continue;
    const pnl = equityPnl(e);
    if (pnl > -MIN_LOSS) continue;
    const warnings: string[] = [];
    if (view.options.some((o) => o.symbol === e.symbol && o.side === "short" && o.optionType === "call")) {
      warnings.push(`You have sold calls on ${e.symbol}. Buy those back first, or they are left without shares behind them.`);
    }
    if (allOptions.some((o) => o.symbol === e.symbol && o.side === "short" && o.optionType === "put")) {
      warnings.push(`You are also short ${e.symbol} puts. Being assigned within 30 days of selling these shares would put the loss off.`);
    }
    const recent = recentBuy(e.symbol, new Set(), false);
    if (recent) warnings.push(recent);
    rows.push({
      id: `eq-${e.symbol}`,
      symbol: e.symbol,
      title: `${e.qty.toLocaleString("en-US", { maximumFractionDigits: 2 })} shares`,
      account: e.account,
      loss: -pnl,
      lossPct: -pnl / (e.qty * e.avgCost),
      term: null, // the broker feed carries no purchase dates for shares
      hedge: false,
      sold: false,
      note: null,
      warnings,
    });
  }

  const listed = view.options.filter((o) => !isCashSettledIndex(o.symbol));
  const spreadLegs = listed.filter((o) => o.kind === "put-spread" || o.kind === "call-spread");
  const { spreads, orphans } = buildSpreads(spreadLegs);

  const common = (symbol: string, own: Set<string>, hedge: boolean) => {
    const warnings: string[] = [];
    if (hedge) warnings.push("This is one of your hedges: closing it takes its protection away unless you roll it.");
    const recent = recentBuy(symbol, own, hedge);
    if (recent) warnings.push(recent);
    return warnings;
  };

  const expiryNote = (exp: string) => (exp <= yearEnd ? `Expires ${md(exp)}, so the result lands in this year either way.` : null);

  for (const s of spreads) {
    if (s.pnl > -MIN_LOSS) continue;
    const hedge = s.kind === "put-spread" && !s.isCredit;
    const paid = -s.netCredit * 100 * s.qty;
    rows.push({
      id: s.id,
      symbol: s.symbol,
      title: `${s.qty} × ${mdy(s.expiration)} ${strike(s.isCredit ? s.shortStrike : s.longStrike)}/${strike(s.isCredit ? s.longStrike : s.shortStrike)} ${s.optionType} spread`,
      account: s.short.account,
      loss: -s.pnl,
      lossPct: s.isCredit || paid <= 0 ? null : -s.pnl / paid,
      term: s.openedAt ? "short" : null,
      hedge,
      sold: false,
      note: expiryNote(s.expiration),
      warnings: common(s.symbol, new Set([s.short.id, s.long.id]), hedge),
    });
  }
  for (const o of [...listed.filter((x) => x.kind !== "put-spread" && x.kind !== "call-spread"), ...orphans]) {
    const pnl = optionPnl(o);
    if (pnl > -MIN_LOSS) continue;
    const hedge = o.kind === "leap-put-hedge";
    // A sold option is always short-term; a bought one goes long-term after a year.
    const term = o.side === "short" ? "short" : o.openedAt ? (today >= longTermDate(o.openedAt.slice(0, 10)) ? "long" : "short") : null;
    const warnings = common(o.symbol, new Set([o.id]), hedge);
    rows.push({
      id: o.id,
      symbol: o.symbol,
      title: `${o.qty} × ${mdy(o.expiration)} ${strike(o.strike)} ${o.optionType}${o.side === "short" ? " (sold)" : ""}`,
      account: o.account,
      loss: -pnl,
      lossPct: o.side === "long" && o.entryPerShare > 0 ? -pnl / (o.entryPerShare * 100 * o.qty) : null,
      term,
      hedge,
      sold: o.side === "short",
      note: expiryNote(o.expiration),
      warnings,
    });
  }
  rows.sort((a, b) => b.loss - a.loss);
  return { rows, indexSkipped: listed.length < view.options.length };
}

export interface RedeployResult {
  rows: RedeployRow[];
  heldOut: string[]; // would have made the list, but already held
  scored: number;
  asOf: string | null; // the oldest reading behind the list
}

export function redeployList(
  approved: string[],
  data: Record<string, Fundamentals>,
  held: ReadonlySet<string>,
  closed: ClosedTrade[],
  earnings: Record<string, string>,
  today: string,
): RedeployResult {
  const since = addDays(today, -WASH_DAYS);
  const rows: RedeployRow[] = [];
  const heldOut: string[] = [];
  let scored = 0;
  let asOf: string | null = null;
  for (const symbol of approved) {
    const f = data[symbol];
    const quality = f ? scoreCompany(f) : null;
    if (!f || !quality) continue;
    scored++;
    if (!asOf || f.asof < asOf) asOf = f.asof;
    if (!f.price || !f.high52) continue;
    const price = f.price;
    const offHigh = 1 - price / f.high52;
    if (offHigh < MIN_OFF_HIGH || quality.score < MIN_SCORE) continue;
    if (held.has(symbol)) {
      heldOut.push(symbol);
      continue;
    }
    const lossDates = closed.filter((c) => c.symbol === symbol && c.pnl < 0 && c.closedAt.slice(0, 10) >= since).map((c) => c.closedAt.slice(0, 10)).sort();
    const vs = (ref: number | null) => (ref ? price / ref - 1 : null);
    const target = (t: number | null) => (t ? t / price - 1 : null);
    const er = earnings[symbol];
    rows.push({
      symbol,
      name: f.name,
      sector: f.sector,
      price,
      quality,
      offHigh,
      toTarget: target(f.targetMean),
      targetLowPct: target(f.targetLow),
      targetHighPct: target(f.targetHigh),
      analysts: f.analysts,
      vs200: vs(f.sma200),
      fromLow: vs(f.low52),
      beta: f.beta,
      earnings: er && er >= today ? er : null,
      putCash: price * 100,
      cyclical: isCyclical(f),
      soldAtLoss: lossDates.at(-1) ?? null,
    });
  }
  rows.sort((a, b) => b.quality.score - a.quality.score || b.offHigh - a.offHigh);
  return { rows, heldOut, scored, asOf };
}
