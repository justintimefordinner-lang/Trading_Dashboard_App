// Example-mode inputs for the Hedge Desk that the example snapshot does not carry:
// QQQ and SMH put chains, the VIX futures pair, and a few days of the daily log.
// With these the example page prices its hedges, reads its curve from futures and
// shows a filled-in log, the way it does on a connected account.
//
// The chains are worked out, not quoted: Black-Scholes puts off the example prices
// and volatility readings (lib/example-market.ts), with the usual skew that makes
// lower strikes dearer. They are plausible, and they are not a market.
import type { DeskChain, DeskPut } from "./hedge-playbook";
import type { HedgeLogLine } from "./hedge-log";
import { EXAMPLE_MARKET } from "./example-market";

const DAY_MS = 86_400_000;
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

/** Standard normal CDF (Abramowitz and Stegun 26.2.17). */
function cdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/** A European put with no carry. */
function putPrice(spot: number, strike: number, years: number, vol: number): number {
  const sd = vol * Math.sqrt(years);
  if (!(sd > 0)) return Math.max(0, strike - spot);
  const d1 = (Math.log(spot / strike) + 0.5 * sd * sd) / sd;
  const d2 = d1 - sd;
  return Math.max(0, strike * cdf(-d2) - spot * cdf(-d1));
}

// Days to each listed expiration: one inside every window the playbook buys in
// (1–2 weeks, 6–8 weeks, 6–10 weeks, 2–3 months).
const EXPIRY_DAYS = [10, 21, 35, 49, 63, 77, 91];

/** A put chain from 30% below the price to 2% above it, in $5 strikes. */
function chain(sym: string, price: number, baseVol: number): DeskChain {
  const puts: DeskPut[] = [];
  for (const dte of EXPIRY_DAYS) {
    for (let strike = Math.ceil((price * 0.7) / 5) * 5; strike <= price * 1.02; strike += 5) {
      // Skew: each 10% further below the market adds about 12% to the volatility.
      const vol = baseVol * (1 + 1.2 * Math.max(0, (price - strike) / price));
      const mid = putPrice(price, strike, dte / 365, vol);
      if (mid < 0.05) continue;
      const half = Math.max(0.02, mid * 0.02);
      puts.push({ exp: isoDay(dte), dte, strike, bid: +(mid - half).toFixed(2), ask: +(mid + half).toFixed(2) });
    }
  }
  return { sym, price, puts };
}

export function exampleChains(spots: { QQQ: number | null; SMH: number | null }): { QQQ: DeskChain | null; SMH: DeskChain | null } {
  const qqqVol = EXAMPLE_MARKET.vxn / 100; // VXN is QQQ's own 30-day implied volatility
  return {
    QQQ: spots.QQQ ? chain("QQQ", spots.QQQ, qqqVol) : null,
    SMH: spots.SMH ? chain("SMH", spots.SMH, qqqVol * 1.65) : null, // chip-fund options run about two-thirds richer
  };
}

/** This month's and next month's VIX futures, placed between spot VIX and 3-month VIX
 *  (a little over half way, and four fifths of the way), so the curve the desk reads
 *  slopes the way the real term structure did that day: up in a calm market, flat or
 *  inverted in a stressed one. */
const VX_GAP = EXAMPLE_MARKET.vix3m - EXAMPLE_MARKET.vix;
export const EXAMPLE_VX = { front: +(EXAMPLE_MARKET.vix + 0.54 * VX_GAP).toFixed(2), next: +(EXAMPLE_MARKET.vix + 0.8 * VX_GAP).toFixed(2) };

/** The last few weekdays of the log, ending at today's line, so the Daily log tab is not empty. */
export function exampleHedgeLog(today: Omit<HedgeLogLine, "note"> | null): HedgeLogLine[] {
  if (!today) return [];
  const notes = ["", "Sold half of the SMH 500/455 put spread at $38.70.", "", "Bought 1 QQQ 575 put at $6.71, a third of this round.", ""];
  const lines: HedgeLogLine[] = [{ ...today, auto: true }];
  let back = 0;
  for (let n = 0; n < notes.length; n++) {
    do {
      back += 1;
    } while ([0, 6].includes(new Date(Date.now() - back * DAY_MS).getUTCDay()));
    const drift = 1 + (n % 2 === 0 ? 0.006 : -0.004) * (n + 1);
    lines.push({
      ...today,
      date: isoDay(-back),
      at: new Date(Date.now() - back * DAY_MS).toISOString(),
      vxn: today.vxn != null ? +(today.vxn * drift).toFixed(2) : null,
      vix: today.vix != null ? +(today.vix * drift).toFixed(2) : null,
      total: Math.round(today.total * (2 - drift)),
      bookValue: Math.round(today.bookValue * (1 - 0.03 * (n + 1))),
      auto: true,
      note: notes[n] || undefined,
    });
  }
  return lines;
}
