// Bought puts, and what puts and put spreads pay at expiration. Pure: no fs, no React.
import { optionBasis, optionMarketValue } from "@/lib/calc";
import { buildSpreads, type Spread } from "@/lib/spread";
import type { OptionPosition } from "@/lib/types";

/** A put bought on its own. The bridge tags one "leap-put-hedge" only when it has a year or
 *  more left and "other" when it has less, so both count: a put doesn't change what it is
 *  as it ages. Legs of a spread carry the spread's kind and are not included. */
export const isBoughtPut = (o: Pick<OptionPosition, "optionType" | "side" | "kind">): boolean =>
  o.optionType === "put" && o.side === "long" && (o.kind === "leap-put-hedge" || o.kind === "other");

export const isSpreadLeg = (o: Pick<OptionPosition, "kind">): boolean => o.kind === "put-spread" || o.kind === "call-spread";

/** Everything the Puts & Spreads page shows. */
export const isPutOrSpread = (o: OptionPosition): boolean => isBoughtPut(o) || isSpreadLeg(o);

/** Positions, not legs: each bought put, each complete spread, and any leg left unpaired. */
export function countPutsAndSpreads(options: OptionPosition[]): number {
  const { spreads, orphans } = buildSpreads(options.filter(isSpreadLeg));
  return options.filter(isBoughtPut).length + spreads.length + orphans.length;
}

export interface PutLine {
  id: string;
  label: string; // "$625 put ×1", "$665/$625 spread ×2"
  top: number; // the higher strike: it starts paying (or costing) below here
  floor: number | null; // the lower strike of a spread: the most it can pay (or cost) is reached here
  qty: number;
  dte: number;
  sold: boolean; // a sold (bull put) spread costs money as the stock falls
  value: number; // $ now; negative = what a sold spread would cost to close
}

export interface PutGroup {
  symbol: string;
  price: number | null;
  lines: PutLine[];
  value: number;
}

const strike = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

function spreadLine(sp: Spread): PutLine {
  const top = Math.max(sp.longStrike, sp.shortStrike);
  const floor = Math.min(sp.longStrike, sp.shortStrike);
  return {
    id: sp.id,
    label: `${strike(top)}/${strike(floor)} spread ×${sp.qty}`,
    top,
    floor,
    qty: sp.qty,
    dte: sp.dte,
    sold: sp.shortStrike > sp.longStrike,
    value: -sp.netMark * 100 * sp.qty,
  };
}

/** Bought puts and put spreads by underlying, soonest expiration first; biggest group first. */
export function putGroups(puts: OptionPosition[], spreads: Spread[], dteOf: (iso: string) => number): PutGroup[] {
  const groups = new Map<string, PutGroup>();
  const add = (symbol: string, price: number | null | undefined, line: PutLine) => {
    const g = groups.get(symbol) ?? { symbol, price: null, lines: [], value: 0 };
    g.price ??= price && price > 0 ? price : null;
    g.lines.push(line);
    g.value += line.value;
    groups.set(symbol, g);
  };
  for (const o of puts) {
    add(o.symbol, o.underlyingPrice, {
      id: o.id, label: `${strike(o.strike)} put ×${o.qty}`, top: o.strike, floor: null, qty: o.qty,
      dte: dteOf(o.expiration), sold: false, value: optionMarketValue(o),
    });
  }
  for (const sp of spreads) if (sp.optionType === "put") add(sp.symbol, sp.underlyingPrice, spreadLine(sp));
  for (const g of groups.values()) g.lines.sort((a, b) => a.dte - b.dte || b.top - a.top);
  return [...groups.values()].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

/** Dollars one line is worth at its own expiration with the underlying at `price`. */
export function payAtExpiry(l: PutLine, price: number): number {
  const below = (k: number) => Math.max(k - price, 0);
  const perShare = below(l.top) - (l.floor == null ? 0 : below(l.floor));
  return (l.sold ? -1 : 1) * perShare * 100 * l.qty;
}

/** Most the open puts and spreads can lose from here on their entry prices. */
export const putsAtRisk = (puts: OptionPosition[], spreads: Spread[]): number =>
  puts.reduce((s, o) => s + optionBasis(o), 0) + spreads.reduce((s, x) => s + x.maxLoss, 0);
