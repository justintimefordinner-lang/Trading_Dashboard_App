// "How I'm positioned": the cash reserve against the VXN cash guide, beside what the
// open hedges are worth and cost. Pure sums, shared by the card and its picture.
import { VXN_GUIDE } from "./vxn";

export interface PositionedHedge {
  id: string;
  expiration: string; // YYYY-MM-DD
  sym: string;
  qty: number;
  strikes: string; // the bought strike first: "670" or "610/580"
  kind: string; // "put", "put spread", "VIX call spread"
  value: number; // worth now, both legs
  cost: number; // paid to open, both legs
}
export interface PositionedInput {
  date: string; // the day the account data was pulled
  total: number; // account value
  uncommitted: number; // cash after commitments, signed (calc.netCashValue)
  optionsBuyingPower: number;
  vxn: { level: number; when: string } | null;
  hedges: PositionedHedge[];
}
export interface GuideRow {
  name: string;
  level: string;
  range: string;
  here: boolean;
}
export interface Positioned {
  withBuyingPower: boolean;
  label: string;
  reserve: number; // dollars
  reservePct: number | null;
  verdict: "within" | "above" | "below" | null;
  sentence: string;
  guide: GuideRow[];
  value: number;
  valuePct: number | null;
  cost: number;
  costPct: number | null;
}

const rangeText = (lo: number, hi: number) => `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`;

export function positioned(i: PositionedInput, includeBuyingPower: boolean): Positioned {
  const share = (n: number) => (i.total > 0 ? n / i.total : null);
  // Each dollar counts once. A broker's option buying power is already net of what is
  // committed and can include the account's own cash, so the larger of the two is used,
  // never the sum.
  const withBuyingPower = includeBuyingPower && i.optionsBuyingPower > i.uncommitted;
  const reserve = withBuyingPower ? i.optionsBuyingPower : i.uncommitted;
  const reservePct = share(reserve);

  // The guide's own rule: a level on a boundary belongs to the row that starts there,
  // except exactly 35, which is still Very Fearful.
  const v = i.vxn?.level ?? null;
  const band = v == null ? null : (VXN_GUIDE.find((b) => (v >= b.low && v < b.high && b.low < 35) || (b.low === 30 && v === 35) || (b.low === 35 && v > 35)) ?? null);
  let verdict: Positioned["verdict"] = null;
  let sentence = "VXN unavailable";
  if (band && reservePct != null) {
    verdict = reservePct < band.cashLow ? "below" : reservePct > band.cashHigh ? "above" : "within";
    sentence = `${verdict === "within" ? "Within" : verdict === "above" ? "Above" : "Below"} my ${rangeText(band.cashLow, band.cashHigh)} cash range`;
  }
  const value = i.hedges.reduce((s, h) => s + h.value, 0);
  const cost = i.hedges.reduce((s, h) => s + h.cost, 0);
  return {
    withBuyingPower,
    label: withBuyingPower ? "Cash & buying power" : "Available cash",
    reserve,
    reservePct,
    verdict,
    sentence,
    guide: [...VXN_GUIDE].reverse().map((b) => ({
      name: b.label,
      level: b.low === 0 ? `<${b.high}` : b.high === Infinity ? `>${b.low}` : `${b.low}–${b.high}`,
      range: rangeText(b.cashLow, b.cashHigh),
      here: b === band,
    })),
    value,
    valuePct: share(value),
    cost,
    costPct: share(cost),
  };
}
