// Portfolio allocation for the Risk tab: what the book is made of, by risk level,
// by AI-bottleneck basket, and by where the money sits. Follows the "Build your
// own portfolio allocation page" rules (Dec 2026):
//
//   - Shares / ETFs at shares x price.
//   - LEAPS calls at market value; QQQ / SPY and other broad index funds go in
//     the "Broad market" basket.
//   - Cash-secured puts at the cash set aside (strike x 100 x contracts), one line
//     per ticker. A toggle leaves them out, which hands that cash back to free cash.
//   - Crash hedges (long puts and debit put spreads on QQQ / SMH / SPY) at market
//     value, as their own "Crash hedges" line and risk slice.
//   - Covered calls add no value (the shares are already counted); those shares
//     are labelled "covered" and flagged when a call's strike is below cost basis.
//   - Credit spreads and any other options are left out.
//   - Free cash = total cash - put set-aside.
//   - Risk Low / Medium / High from the approved-stocks sheet; leveraged ETFs and
//     LEAPS calls are High; cash-secured puts take the stock's level; hedges are "Hedge".
//
// Pure — no fs, no React — so the server builds the lines and the client
// re-summarizes them when a toggle flips.
import type { Snapshot } from "./types";
import { cryptoValue, cspCollateral, equityValue, isCashEquivalent, isCashSettledIndex, optionNetValue, strikeBelowCost } from "./calc";

export type RiskLevel = "Low" | "Medium" | "High" | "Hedge" | "Untagged";
export type LineType = "Shares" | "LEAPS call" | "Cash-secured put" | "Crash hedge" | "Crypto";

export interface AllocTag {
  basket?: string;
  risk?: string;
  name?: string;
}

export interface AllocLine {
  symbol: string;
  name: string;
  type: LineType;
  basket: string;
  risk: RiskLevel;
  aiInfra: boolean;
  value: number;
  covered?: boolean; // shares with a covered call written against them
  ccBelowCost?: boolean; // a covered call's strike sits below the shares' cost basis
}

export interface AllocationData {
  lines: AllocLine[];
  totalCash: number; // cash + money-market funds, every account
  putSetAside: number; // cash behind the cash-secured puts
  accountCount: number;
  tagsAsOf: string | null; // the sheet's "Data as of" date
  tagged: boolean; // any sheet tags at all
}

/** Baskets that count as AI infrastructure. Everything else does not. */
export const AI_INFRA_BASKETS = [
  "Custom Silicon",
  "Lithography & Fab Tools",
  "Memory Supercycle",
  "HBM / Packaging",
  "Photonics / CPO",
  "Networking / Retimers",
  "Connectors & Interconnect",
  "Storage",
  "Cooling",
  "Power & Grid",
  "AI Cloud / Neoclouds",
];
const basketKey = (b: string) => b.toLowerCase().replace(/[^a-z0-9]/g, "");
const AI_KEYS = new Set(AI_INFRA_BASKETS.map(basketKey));
export const isAiInfraBasket = (b: string) => AI_KEYS.has(basketKey(b));

export const HEDGE_SYMBOLS = new Set(["QQQ", "SMH", "SPY"]);
export const BROAD_MARKET = "Broad market";
export const CRASH_HEDGES = "Crash hedges";
export const UNTAGGED = "Untagged";

// Broad index funds: "Broad market" basket and Low risk unless the sheet says otherwise.
const BROAD_INDEX = new Set(["QQQ", "QQQM", "SPY", "SPLG", "VOO", "IVV", "VTI", "ITOT", "SCHB", "SCHX", "DIA", "IWM", "RSP", "VT"]);
// The sheet's own broad-ETF basket also lands under "Broad market" in the money view.
const BROAD_BASKETS = new Set([basketKey(BROAD_MARKET), basketKey("Broad ETF")]);

// Leveraged / inverse ETFs: always High.
const LEVERAGED = new Set([
  "TQQQ", "SQQQ", "QLD", "QID", "UPRO", "SPXU", "SPXL", "SPXS", "SSO", "SDS", "SOXL", "SOXS", "USD", "TECL", "TECS",
  "TNA", "TZA", "UDOW", "SDOW", "FNGU", "FNGD", "LABU", "LABD", "NVDL", "NVDU", "NVDD", "TSLL", "TSLQ", "TSLT", "MSTU",
  "MSTX", "CONL", "AMZU", "AAPU", "GGLL", "METU", "MSFU", "AMDL", "AVL", "PLTU", "ETHU", "BITX", "BITU", "UVXY", "SVXY",
  "ROM", "DPST", "NAIL", "CURE", "ERX", "GUSH", "NUGT", "JNUG",
]);

function resolveTag(sym: string, tags: Record<string, AllocTag>): { basket: string; risk: RiskLevel | null; name: string } {
  const t = tags[sym] ?? {};
  const broad = BROAD_INDEX.has(sym);
  const basket = t.basket?.trim() || (broad ? BROAD_MARKET : UNTAGGED);
  const r = t.risk as RiskLevel | undefined;
  const risk: RiskLevel | null = r === "Low" || r === "Medium" || r === "High" ? r : broad ? "Low" : null;
  return { basket, risk, name: t.name?.trim() || "" };
}

/** Lines for every account in the snapshot. `tags` = sheet tags with overrides applied. */
export function buildAllocation(snap: Snapshot, tags: Record<string, AllocTag>, tagsAsOf: string | null = null): AllocationData {
  const acc = new Map<string, AllocLine>(); // key: type|symbol
  const add = (symbol: string, type: LineType, value: number, risk: RiskLevel, basket: string, name: string): AllocLine | null => {
    if (!(value > 0)) return null;
    const key = `${type}|${symbol}`;
    const cur = acc.get(key);
    if (cur) {
      cur.value += value;
      if (!cur.name && name) cur.name = name;
      return cur;
    }
    const line: AllocLine = { symbol, name, type, basket, risk, aiInfra: type !== "Crash hedge" && isAiInfraBasket(basket), value };
    acc.set(key, line);
    return line;
  };

  let totalCash = 0;
  let putSetAside = 0;
  let accountCount = 0;
  for (const account of snap.accounts) {
    const data = snap.data[account.id];
    if (!data) continue;
    accountCount += 1;
    const { equities, options, summary } = data;

    for (const e of equities) {
      if (isCashEquivalent(e.symbol)) continue;
      const sym = e.symbol.toUpperCase();
      const t = resolveTag(sym, tags);
      const risk: RiskLevel = LEVERAGED.has(sym) ? "High" : (t.risk ?? "Untagged");
      const line = add(sym, "Shares", equityValue(e), risk, t.basket, t.name || e.name || "");
      // Covered calls add no capital (the shares are already counted) and keep the
      // stock's risk level. The one real extra risk is a strike below the shares'
      // cost basis: assignment there locks in a loss, so it is flagged.
      const calls = options.filter((o) => o.kind === "covered-call" && o.side === "short" && o.symbol.toUpperCase() === sym);
      if (line && calls.length) {
        line.covered = true;
        if (calls.some((o) => strikeBelowCost(o.strike, e.avgCost))) line.ccBelowCost = true;
      }
    }

    if (data.crypto && data.crypto.length) {
      for (const c of data.crypto) add(c.symbol.toUpperCase(), "Crypto", cryptoValue(c), "High", "Crypto", c.name);
    } else if (summary.cryptoValue > 0) {
      add("CRYPTO", "Crypto", summary.cryptoValue, "High", "Crypto", "Crypto holdings");
    }

    for (const o of options) {
      const sym = o.symbol.toUpperCase();
      if (o.kind === "leap-call" && o.side === "long") {
        const t = resolveTag(sym, tags);
        add(sym, "LEAPS call", o.mark * 100 * o.qty, "High", t.basket, t.name);
      } else if (o.kind === "csp" && o.side === "short" && !isCashSettledIndex(sym)) {
        const t = resolveTag(sym, tags);
        const c = cspCollateral(o);
        putSetAside += c;
        // Same risk as owning the shares: a put is the stock you would be assigned.
        add(sym, "Cash-secured put", c, LEVERAGED.has(sym) ? "High" : (t.risk ?? "Untagged"), t.basket, t.name);
      }
    }

    // Crash hedges: on the hedge ETFs, any long put (bought outright) plus the
    // debit put spreads it anchors, valued at net mark. Credit put spreads (short
    // strike above every long strike) are short-dated income trades: left out.
    const hedgeLegs = options.filter(
      (o) => HEDGE_SYMBOLS.has(o.symbol.toUpperCase()) && o.optionType === "put" && o.kind !== "csp" && o.kind !== "covered-call",
    );
    const groups = new Map<string, typeof hedgeLegs>();
    for (const o of hedgeLegs) {
      const k = `${o.symbol.toUpperCase()}|${o.expiration}`;
      groups.set(k, [...(groups.get(k) ?? []), o]);
    }
    for (const [k, legs] of groups) {
      const longs = legs.filter((o) => o.side === "long");
      if (longs.length === 0) continue;
      const shorts = legs.filter((o) => o.side === "short");
      const topLong = Math.max(...longs.map((o) => o.strike));
      if (shorts.some((s) => s.strike > topLong)) continue; // credit spread
      const net = legs.reduce((s, o) => s + optionNetValue(o), 0);
      const sym = k.split("|")[0];
      add(sym, "Crash hedge", net, "Hedge", CRASH_HEDGES, `${sym} puts / put spreads`);
    }

    // Cash: the balance left once shares, crypto and option marks are backed out
    // of the account total (as calc's netCashValue does), plus money-market funds.
    const optionsNet = options.reduce((s, o) => s + optionNetValue(o), 0);
    const moneyMarket = equities.filter((e) => isCashEquivalent(e.symbol)).reduce((s, e) => s + equityValue(e), 0);
    totalCash += summary.totalValue - summary.equityValue - summary.cryptoValue - optionsNet + moneyMarket;
  }

  return {
    lines: [...acc.values()].sort((a, z) => z.value - a.value),
    totalCash,
    putSetAside,
    accountCount,
    tagsAsOf,
    tagged: Object.keys(tags).length > 0,
  };
}

// ---- Summaries (client-side, re-run when a toggle flips) ---------------------

export interface Slice {
  label: string;
  value: number;
  pct: number;
}

export interface AllocationSummary {
  lines: AllocLine[]; // in the book, largest first
  freeCash: number; // signed: below zero the puts need more than the cash on hand
  book: number; // lines + free cash (when positive)
  aiInfraPct: number;
  highRiskPct: number;
  byRisk: Slice[];
  byBasket: Slice[];
  byPlace: Slice[];
}

export const RISK_ORDER: (RiskLevel | "Cash")[] = ["Low", "Medium", "High", "Hedge", "Untagged", "Cash"];
export const PLACE_ORDER = ["AI infrastructure", BROAD_MARKET, "Other equities", "Cash-secured puts", CRASH_HEDGES, "Free cash"];

export function placeOf(l: AllocLine): string {
  if (l.type === "Crash hedge") return CRASH_HEDGES;
  if (l.type === "Cash-secured put") return "Cash-secured puts";
  if (l.aiInfra) return "AI infrastructure";
  if (BROAD_BASKETS.has(basketKey(l.basket))) return BROAD_MARKET;
  return "Other equities";
}

function slices(map: Map<string, number>, book: number, order?: string[]): Slice[] {
  const out = [...map.entries()].filter(([, v]) => v > 0).map(([label, value]) => ({ label, value, pct: book > 0 ? value / book : 0 }));
  if (order) out.sort((a, z) => order.indexOf(a.label) - order.indexOf(z.label));
  else out.sort((a, z) => z.value - a.value);
  return out;
}

export function summarizeAllocation(d: AllocationData, countPuts: boolean): AllocationSummary {
  const lines = d.lines.filter((l) => countPuts || l.type !== "Cash-secured put");
  const freeCash = d.totalCash - (countPuts ? d.putSetAside : 0);
  const cashSlice = Math.max(0, freeCash);
  const book = lines.reduce((s, l) => s + l.value, 0) + cashSlice;

  const risk = new Map<string, number>();
  const basket = new Map<string, number>();
  const place = new Map<string, number>();
  for (const l of lines) {
    risk.set(l.risk, (risk.get(l.risk) ?? 0) + l.value);
    basket.set(l.basket, (basket.get(l.basket) ?? 0) + l.value);
    const p = placeOf(l);
    place.set(p, (place.get(p) ?? 0) + l.value);
  }
  if (cashSlice > 0) {
    risk.set("Cash", cashSlice);
    basket.set("Free cash", cashSlice);
    place.set("Free cash", cashSlice);
  }
  const ai = lines.filter((l) => l.aiInfra).reduce((s, l) => s + l.value, 0);
  const high = risk.get("High") ?? 0;
  return {
    lines,
    freeCash,
    book,
    aiInfraPct: book > 0 ? ai / book : 0,
    highRiskPct: book > 0 ? high / book : 0,
    byRisk: slices(risk, book, RISK_ORDER),
    byBasket: slices(basket, book),
    byPlace: slices(place, book, PLACE_ORDER),
  };
}
