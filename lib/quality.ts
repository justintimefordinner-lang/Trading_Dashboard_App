// The 0-100 company score on the Taxes page: profitability, growth, balance
// sheet and valuation, each on a straight line between a poor and a strong
// reading, so every point can be shown and argued with. Pure.
//
// It describes the business, not the stock: a high score is not a forecast that
// a fallen price recovers, and nothing in the app trades on it.

/** One name in data/fundamentals.json (the bridge's fundamentals.py, from Yahoo). */
export interface Fundamentals {
  asof: string;
  name: string | null;
  sector: string | null;
  industry: string | null;
  quoteType: string;
  price: number | null;
  high52: number | null;
  low52: number | null;
  sma50: number | null;
  sma200: number | null;
  marketCap: number | null;
  beta: number | null;
  grossMargin: number | null;
  operatingMargin: number | null;
  profitMargin: number | null;
  revenueGrowth: number | null;
  earningsGrowth: number | null;
  totalDebt: number | null;
  totalCash: number | null;
  ebitda: number | null;
  freeCashflow: number | null;
  forwardPE: number | null;
  trailingPE: number | null;
  targetMean: number | null;
  targetLow: number | null;
  targetHigh: number | null;
  analysts: number | null;
}

export interface ScorePart {
  label: string;
  points: number;
  max: number;
  detail: string;
}
export interface QualityScore {
  score: number; // 0-100, over the parts that could be read
  grade: "A" | "B" | "C" | "D";
  parts: ScorePart[];
  headline: string;
}

/** Businesses whose profits rise and fall with prices they do not set (metals,
 *  energy, chips, memory). They look their cheapest and best near a peak. */
export function isCyclical(f: Fundamentals): boolean {
  return f.sector === "Basic Materials" || f.sector === "Energy" || /^Semiconductor|^Computer Hardware/.test(f.industry ?? "");
}

/** Points on a straight line from `poor` (0) to `strong` (max); works either way round. */
function line(v: number, poor: number, strong: number, max: number): number {
  return Math.min(1, Math.max(0, (v - poor) / (strong - poor))) * max;
}
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

export function scoreCompany(f: Fundamentals): QualityScore | null {
  if (f.quoteType !== "EQUITY") return null; // funds have no company accounts
  // Banks and lenders: debt is their raw material and gross margin means nothing.
  const lender = f.sector === "Financial Services";
  const parts: ScorePart[] = [];
  const words: string[] = [];

  if (lender) {
    if (f.profitMargin != null) {
      parts.push({ label: "Profitability", points: line(f.profitMargin, 0, 0.3, 30), max: 30, detail: `${pct(f.profitMargin)} net margin` });
      if (f.profitMargin >= 0.2) words.push("high margins");
    }
  } else if (f.operatingMargin != null && f.grossMargin != null) {
    parts.push({
      label: "Profitability",
      points: line(f.operatingMargin, 0, 0.3, 20) + line(f.grossMargin, 0.2, 0.6, 10),
      max: 30,
      detail: `${pct(f.operatingMargin)} operating margin, ${pct(f.grossMargin)} gross`,
    });
    if (f.operatingMargin >= 0.2) words.push("high margins");
    else if (f.operatingMargin <= 0) words.push("losing money");
  }

  if (f.revenueGrowth != null) {
    const eg = f.earningsGrowth;
    parts.push({
      label: "Growth",
      points: line(f.revenueGrowth, -0.05, 0.25, 15) + (eg != null ? line(eg, -0.1, 0.3, 10) : 0),
      max: eg != null ? 25 : 15,
      detail: `Sales ${f.revenueGrowth >= 0 ? "+" : ""}${pct(f.revenueGrowth)}${eg != null ? `, earnings ${eg >= 0 ? "+" : ""}${pct(eg)}` : ""}, latest quarter on a year ago`,
    });
    if (f.revenueGrowth >= 0.2) words.push("fast growth");
    else if (f.revenueGrowth >= 0.05) words.push("growing");
    else if (f.revenueGrowth < 0) words.push("sales shrinking");
  }

  if (!lender && f.totalDebt != null && f.totalCash != null) {
    const net = f.totalDebt - f.totalCash;
    const turns = f.ebitda != null && f.ebitda > 0 ? net / f.ebitda : null;
    const debt = net <= 0 ? 12 : turns != null ? line(turns, 4, 0, 12) : 0;
    const fcf = f.freeCashflow;
    parts.push({
      label: "Balance sheet",
      points: debt + (fcf != null && fcf > 0 ? 8 : 0),
      max: fcf != null ? 20 : 12,
      detail: `${net <= 0 ? "More cash than debt" : turns != null ? `Net debt ${turns.toFixed(1)}× yearly earnings (EBITDA)` : "Net debt with no positive earnings"}${fcf != null ? `, ${fcf > 0 ? "positive" : "negative"} free cash flow` : ""}`,
    });
    if (net > 0 && (turns == null || turns >= 3)) words.push("heavy debt");
  }

  if (f.forwardPE != null) {
    parts.push({
      label: "Valuation",
      points: f.forwardPE > 0 ? line(f.forwardPE, 45, 12, 25) : 0,
      max: 25,
      detail: f.forwardPE > 0 ? `${f.forwardPE.toFixed(0)}× next year's expected earnings` : "Not expected to earn a profit next year",
    });
    if (f.forwardPE > 0 && f.forwardPE <= 18) words.push("cheap");
    else if (f.forwardPE > 40) words.push("expensive");
  }

  const max = parts.reduce((s, p) => s + p.max, 0);
  if (max < 60) return null; // too little to judge on
  const score = Math.round((parts.reduce((s, p) => s + p.points, 0) / max) * 100);
  const text = words.join(", ");
  return {
    score,
    grade: score >= 80 ? "A" : score >= 65 ? "B" : score >= 50 ? "C" : "D",
    parts,
    headline: text ? text[0].toUpperCase() + text.slice(1) : "Average on most counts",
  };
}
