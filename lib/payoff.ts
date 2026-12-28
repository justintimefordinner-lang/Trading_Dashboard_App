// Options bought on their own, and what they and vertical spreads pay at expiration.
// Pure: no fs, no React.
import { optionMarketValue } from "@/lib/calc";
import { buildSpreads, type Spread } from "@/lib/spread";
import type { OptionPosition } from "@/lib/types";

/** A put bought on its own. The bridge tags one "leap-put-hedge" only when it has a year or
 *  more left and "other" when it has less, so both count: a put doesn't change what it is
 *  as it ages. Legs of a spread carry the spread's kind and are not included. */
export const isBoughtPut = (o: Pick<OptionPosition, "optionType" | "side" | "kind">): boolean =>
  o.optionType === "put" && o.side === "long" && (o.kind === "leap-put-hedge" || o.kind === "other");

/** Any call or put bought on its own, whatever its expiration: the Calls & Puts page. */
export const isBoughtOption = (o: Pick<OptionPosition, "optionType" | "side" | "kind">): boolean =>
  o.side === "long" && (o.kind === "leap-call" || o.kind === "leap-put-hedge" || o.kind === "other");

export const isSpreadLeg = (o: Pick<OptionPosition, "kind">): boolean => o.kind === "put-spread" || o.kind === "call-spread";

/** Spreads, not legs: each complete vertical, and any leg left unpaired. */
export function countSpreads(options: OptionPosition[]): number {
  const { spreads, orphans } = buildSpreads(options.filter(isSpreadLeg));
  return spreads.length + orphans.length;
}

export interface PayoffLine {
  id: string;
  label: string; // "$625 put ×1", "$665/$625 put spread ×2"
  type: "put" | "call";
  start: number; // the strike where it starts to pay (or cost): below it for a put, above it for a call
  limit: number | null; // a spread's other strike: the most it can pay (or cost) is reached here
  qty: number;
  dte: number;
  sold: boolean; // a sold spread loses money past its start
  value: number; // $ now; negative = what a sold spread would cost to close
}

export interface PayoffGroup {
  symbol: string;
  price: number | null;
  lines: PayoffLine[];
  value: number;
}

const strike = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

function optionLine(o: OptionPosition, dte: number): PayoffLine {
  return {
    id: o.id, label: `${strike(o.strike)} ${o.optionType} ×${o.qty}`, type: o.optionType, start: o.strike, limit: null,
    qty: o.qty, dte, sold: false, value: optionMarketValue(o),
  };
}

function spreadLine(sp: Spread): PayoffLine {
  const hi = Math.max(sp.longStrike, sp.shortStrike);
  const lo = Math.min(sp.longStrike, sp.shortStrike);
  const [start, limit] = sp.optionType === "put" ? [hi, lo] : [lo, hi];
  return {
    id: sp.id, label: `${strike(start)}/${strike(limit)} ${sp.optionType} ×${sp.qty}`, type: sp.optionType, start, limit,
    qty: sp.qty, dte: sp.dte, sold: sp.shortStrike === start, value: -sp.netMark * 100 * sp.qty,
  };
}

/** Bought options and spreads by underlying, soonest expiration first inside each. Underlyings
 *  with puts come first (they are the protection), then the largest by value. */
export function payoffGroups(options: OptionPosition[], spreads: Spread[], dteOf: (iso: string) => number): PayoffGroup[] {
  const groups = new Map<string, PayoffGroup>();
  const add = (symbol: string, price: number | null | undefined, line: PayoffLine) => {
    const g = groups.get(symbol) ?? { symbol, price: null, lines: [], value: 0 };
    g.price ??= price && price > 0 ? price : null;
    g.lines.push(line);
    g.value += line.value;
    groups.set(symbol, g);
  };
  for (const o of options) add(o.symbol, o.underlyingPrice, optionLine(o, dteOf(o.expiration)));
  for (const sp of spreads) add(sp.symbol, sp.underlyingPrice, spreadLine(sp));
  for (const g of groups.values()) g.lines.sort((a, b) => a.dte - b.dte || b.start - a.start);
  const hasPut = (g: PayoffGroup) => (g.lines.some((l) => l.type === "put") ? 0 : 1);
  return [...groups.values()].sort((a, b) => hasPut(a) - hasPut(b) || Math.abs(b.value) - Math.abs(a.value));
}

/** Dollars one line is worth at its own expiration with the underlying at `price`. */
export function payAtExpiry(l: PayoffLine, price: number): number {
  const past = (k: number) => Math.max(l.type === "put" ? k - price : price - k, 0);
  const perShare = past(l.start) - (l.limit == null ? 0 : past(l.limit));
  return (l.sold ? -1 : 1) * perShare * 100 * l.qty;
}
