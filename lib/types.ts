// Domain models for the portfolio app.
// Data is loaded from data/*.json (written by the data bridge) at runtime, with a
// built-in example dataset as a fallback. The shapes below are the contract the UI
// relies on, independent of where the data comes from.

export interface Account {
  id: string;
  mask: string; // last-4 masked id, e.g. "••••0000"
  type: string; // "margin" | "cash"
  brokerageType: string; // "individual"
  nickname?: string;
  isDefault: boolean;
}

export interface PortfolioSummary {
  totalValue: number;
  equityValue: number;
  optionsValue: number;
  cryptoValue: number;
  cash: number;
  buyingPower: number;
  optionsBuyingPower?: number; // Schwab options buying power (deployable, net of collateral)
}

export interface Equity {
  symbol: string;
  name: string;
  qty: number;
  avgCost: number; // average cost per share
  price: number; // latest close per share
  account?: string; // Combined View only: the account(s) these shares sit in (label; "A + B" when merged)
  accountIndex?: number; // Combined View only: the account's position in the combined set, which picks its marker colour
  dayChange?: number | null; // per-share $ move today (vs prior close), for Top Movers
  coveredCalls?: CoveredCallQuote[]; // ~30Δ call premiums at 1–4 week tenors (holdings ≥100 sh)
  callChain?: CallChainQuote[]; // every call with a bid 7–21 days out, at the money or above (holdings ≥100 sh)
  bbSigma?: number | null; // current price's σ from its 20-day mean (−2 = lower band)
  gamma?: GammaWalls | null; // naive dealer-gamma walls from option OI (holdings ≥100 sh)
  priceHistory?: number[] | null; // last ~7 daily closes (oldest→newest), for the expanded mini chart
}

// Naive dealer-gamma walls from option open interest — same shape the Brief uses.
export interface GammaWalls {
  flip: number | null; // zero-gamma flip strike
  callWall: number | null; // highest call-OI strike (resistance)
  putWall: number | null; // highest put-OI strike (support)
  net: "pos" | "neg"; // net dealer gamma sign
}

// One ~30-delta covered-call quote at a target tenor, written by the bridge for held
// stock of ≥100 shares. Premiums refresh on a short cache during market hours.
export interface CoveredCallQuote {
  targetDte: number; // requested tenor (14 | 21 | 30)
  dte: number; // actual days to the chosen expiration
  strike: number;
  delta: number;
  mark: number; // premium per share to sell the call
  premPct: number; // mark ÷ spot, %
  annPct: number | null; // premPct annualized (×365/dte)
  oi: number;
  bbSigma?: number | null; // this call strike's σ from the underlying's 20-day mean
}

/** One call from the bridge's full list: what the covered-call rule picks from. */
export interface CallChainQuote {
  exp: string; // YYYY-MM-DD
  dte: number;
  strike: number;
  bid: number;
  mark: number;
  delta?: number | null;
}

export interface CryptoHolding {
  symbol: string; // e.g. "BTC"
  name: string; // e.g. "Bitcoin"
  qty: number;
  avgCost?: number; // average cost per unit (optional — connector may not supply)
  price: number; // latest price per unit
}

// Extended to carry every category the Schwab bridge (export_to_app.py)
// classifies. The original three (csp / leap-call / leap-put-hedge) still drive
// the CSP and LEAPS tabs; the rest flow through the data so nothing is dropped
// and get their own surfaces incrementally.
export type OptionKind =
  | "leap-call"
  | "leap-put-hedge"
  | "csp"
  | "covered-call"
  | "put-spread"
  | "call-spread"
  | "other";

export interface OptionPosition {
  id: string;
  kind: OptionKind;
  symbol: string;
  optionType: "call" | "put";
  side: "long" | "short";
  qty: number;
  strike: number;
  expiration: string; // ISO yyyy-mm-dd
  entryPerShare: number; // premium per share at entry (cost basis); positive magnitude
  mark: number; // current mark per share
  delta: number;
  gamma?: number | null; // dΔ/dS (long-option convention), for the Simulate projection
  vega?: number | null; // dV/dσ per vol-point (long-option convention), for the Simulate IV-shift term
  theta: number;
  iv: number; // implied volatility (decimal, e.g. 0.61)
  breakeven: number;
  underlyingPrice?: number; // current price of the underlying (for "to strike")
  underlyingChange?: number | null; // underlying per-share $ move today (Top Movers)
  underlyingClose?: number | null; // regular-session close — Simulate reference price
  underlyingLive?: number | null; // current/after-hours last — Simulate target price
  dayValueChange?: number | null; // this leg's signed $ value move today (Top Movers)
  bbSigma?: number | null; // strike's σ from the underlying's 20-day mean (−2 = lower BB)
  chanceOfProfitShort?: number; // 0..1, for short positions
  openedAt?: string; // ISO date the position was opened (held positions only)
  erDate?: string | null; // next earnings date (ISO) for the underlying, if known
  account?: string; // Combined View only: the account this position came from (its label)
  accountIndex?: number; // Combined View only: the account's position in the combined set, which picks its marker colour
}

export interface ValuePoint {
  label: string;
  value: number;
}

export interface ResearchIdea {
  symbol: string;
  name: string;
  strategy: "csp" | "leap";
  thesis: string;
  signal: string; // short tag, e.g. "IV rank 62%"
  watch: boolean;
}

// ---- CSP screener model ----------------------------------------------------
/**
 * A screened cash-secured-put candidate. Raw inputs only — the composite score
 * is computed at render time by lib/csp-model.ts so the breakdown is always
 * visible. Fields the data bridge can't supply (IV Rank, technicals,
 * event calendar) are nullable and the score renormalizes over what's present.
 */
export interface CSPCandidate {
  id: string;
  symbol: string;
  name: string;
  sector: string;
  underlyingPrice: number;
  strike: number;
  expiration: string; // ISO yyyy-mm-dd
  dte: number;
  bid: number;
  ask: number;
  mark: number; // per share
  delta: number; // assignment proxy, magnitude (e.g. 0.21)
  theta: number;
  iv: number; // decimal (absolute IV)
  openInterest: number;
  volume: number;
  chanceOfProfitShort: number; // 0..1
  fundamentals: {
    largeCap: boolean | null;
    sp500: boolean | null;
    profitable: boolean | null;
  };
  ivRank: number | null; // 0..100; null = no historical-IV feed
  technical: {
    aboveSma50: boolean | null;
    rsi: number | null;
    strikeBelowSupport: boolean | null;
  };
  flags: {
    earningsBeforeExp: boolean | null; // null = unverified (no earnings feed)
    exDivBeforeExp: boolean | null;
  };
  source?: "holding" | "discovered"; // how the name entered the screen
  instrumentId?: string;
}

export interface CSPCandidatesFile {
  meta: {
    generatedAt: string;
    pricesAsOf: string;
    dteBasis: string; // human note, e.g. "as of 2026-06-15"
    universe: string;
    note?: string;
  };
  candidates: CSPCandidate[];
}

// A closed cash-secured-put round-trip (reconstructed from option order history).
export interface ClosedCSP {
  id: string;
  accountId?: string; // the Schwab account (same opaque id as the snapshot); absent on records built before the bridge stamped it
  symbol: string;
  name: string;
  strike: number;
  expiration: string;
  openedAt: string;
  closedAt: string;
  contracts: number;
  creditPerShare: number;
  creditReceived: number; // $ credit at open
  costToClose: number; // $ debit to buy-to-close (0 if expired)
  realizedPnl: number; // $
  outcome: "closed_profit" | "closed_loss" | "expired" | "assigned";
  daysHeld: number;
  collateral: number;
  returnOnCollateral: number; // decimal
  annualized: number; // decimal
}

export interface ClosedCSPFile {
  meta: { generatedAt: string; source: string; note?: string };
  closed: ClosedCSP[];
}

// A closed long-LEAP round-trip (reconstructed from option order history).
export interface ClosedLeap {
  id: string;
  accountId?: string; // the Schwab account (same opaque id as the snapshot); absent on records built before the bridge stamped it
  symbol: string;
  name: string;
  optionType: "call" | "put";
  strike: number;
  expiration: string;
  openedAt: string;
  closedAt: string;
  contracts: number;
  entryPerShare: number; // debit paid per share at open
  costBasis: number; // $ paid at open
  proceeds: number; // $ received at close (0 if expired worthless)
  realizedPnl: number; // proceeds − costBasis
  outcome: "closed_profit" | "closed_loss" | "expired";
  daysHeld: number;
  returnPct: number; // realizedPnl ÷ costBasis (decimal)
  annualized: number; // decimal
}

export interface ClosedLeapFile {
  meta: { generatedAt: string; source: string; note?: string };
  closed: ClosedLeap[];
}

// A closed covered-call round-trip (short call written against stock).
export interface ClosedCoveredCall {
  id: string;
  accountId?: string; // the Schwab account (same opaque id as the snapshot); absent on records built before the bridge stamped it
  symbol: string;
  name: string;
  strike: number;
  expiration: string;
  openedAt: string;
  closedAt: string;
  contracts: number;
  creditPerShare: number;
  creditReceived: number; // $ collected at open
  costToClose: number; // $ to buy-to-close (0 if expired)
  realizedPnl: number;
  outcome: "closed_profit" | "closed_loss" | "expired" | "assigned"; // assigned = called away; premium folded into the shares' sale proceeds, no option gain booked
  daysHeld: number;
  returnOnNotional: number; // realizedPnl ÷ (strike × 100 × contracts), decimal
  annualized: number; // decimal
}

export interface ClosedCoveredFile {
  meta: { generatedAt: string; source: string; note?: string };
  closed: ClosedCoveredCall[];
}

// A closed vertical-spread round-trip (short + long leg, same expiration).
export interface ClosedSpread {
  id: string;
  accountId?: string; // the Schwab account (same opaque id as the snapshot); absent on records built before the bridge stamped it
  symbol: string;
  name: string;
  optionType: "call" | "put";
  shortStrike: number;
  longStrike: number;
  width: number;
  expiration: string;
  openedAt: string;
  closedAt: string;
  contracts: number;
  isCredit: boolean;
  netCreditPerShare: number; // signed per share: + credit, − debit
  netOpen: number; // $ net received(+)/paid(−) at open
  netClose: number; // $ net to close (signed)
  realizedPnl: number;
  maxRisk: number; // defined risk in $
  outcome: "closed_profit" | "closed_loss" | "expired";
  daysHeld: number;
  returnOnRisk: number; // realizedPnl ÷ maxRisk, decimal
  annualized: number; // decimal
}

export interface ClosedSpreadFile {
  meta: { generatedAt: string; source: string; note?: string };
  closed: ClosedSpread[];
}

// A closed stock round-trip (FIFO buys→sells, or short cover).
export interface ClosedStock {
  id: string;
  accountId?: string; // the Schwab account (same opaque id as the snapshot); absent on records built before the bridge stamped it
  symbol: string;
  name: string;
  side: "long" | "short";
  shares: number;
  avgOpen: number; // avg fill at the opening side
  avgClose: number; // avg fill at the closing side
  costBasis: number; // $ at open
  proceeds: number; // $ at close
  realizedPnl: number;
  outcome: "closed_profit" | "closed_loss";
  openedAt: string;
  closedAt: string;
  daysHeld: number;
  returnPct: number; // realizedPnl ÷ costBasis (decimal)
  annualized: number; // decimal
  manualBasis?: boolean; // the cost came from the user (manual_cost_basis.json), not from Schwab's feeds
  manualEntry?: boolean; // the whole sale was added by hand (manual_stock_sales.json)
  schwabLots?: boolean; // cost taken from the lots Schwab sold (stock_lot_overrides.json), not first-in-first-out
}

export interface ClosedStockFile {
  meta: { generatedAt: string; source: string; note?: string };
  closed: ClosedStock[];
}

export interface SnapshotMeta {
  generatedAt: string; // ISO timestamp the data was pulled
  pricesAsOf: string; // human label, e.g. "2026-06-12 close"
  source: string; // "schwab-bridge" | "seed"
  coveredCallsNextAt?: string | null; // ISO — when the covered-call ladders next refresh; null off-hours
}

/** Per-account market data. */
export interface AccountData {
  summary: PortfolioSummary;
  equities: Equity[];
  options: OptionPosition[];
  valueHistory: ValuePoint[];
  /**
   * Per-coin crypto holdings. Optional: the data bridge exposes no
   * crypto-positions read tool, so this is absent unless seeded by hand. When
   * absent, the UI falls back to summary.cryptoValue (aggregate only).
   */
  crypto?: CryptoHolding[];
}

/**
 * The live, refreshable market data the UI renders. Produced by the data bridge
 * and written to data/snapshot.json.
 *
 * `data` is keyed by account id (see `accounts[].id`).
 */
export interface Snapshot {
  meta: SnapshotMeta;
  accounts: Account[];
  data: Record<string, AccountData>;
}

// ---------------------------------------------------------------------------
// Portfolio risk — sector concentration.
// The ticker → sector map comes from data/sectors.json (bridge: sectors.py, via
// Yahoo Finance — Schwab's API carries no sector). The buckets are computed in
// the app from the snapshot (lib/portfolio-risk.ts); the cap travels inside the
// result so the UI reads the threshold and the values from the same object.
// ---------------------------------------------------------------------------
export interface SectorEntry {
  sector: string | null; // null = Yahoo had no classification for this ticker
  industry?: string | null;
  quoteType?: string; // "EQUITY" | "ETF" | ...
  asof?: string; // ISO — when this ticker was last looked up
}

export interface SectorsFile {
  asof?: string | null;
  tickers: Record<string, SectorEntry>;
  /** Hand corrections, ticker → sector label. Applied over `tickers` by the app. */
  overrides?: Record<string, string>;
}

/** Upper-cased ticker → sector label, after overrides. */
export type SectorMap = Record<string, string>;

export interface RiskRules {
  sector: { maxAllocationPct: number }; // max share of portfolio value in one sector
}

export interface SectorBucket {
  sector: string;
  value: number; // capital in this sector: stock value + CSP collateral + LEAP/spread capital
  pct: number; // 0..1, share of portfolioValue
  over: boolean; // pct > rules.sector.maxAllocationPct
  unclassified: boolean; // the "no sector known" bucket
  tickers: { symbol: string; value: number }[]; // sorted by value, for the drill-in line
}

export interface PortfolioRisk {
  portfolioValue: number; // every account across every bridge — what each bucket's pct is a share of
  accountCount: number;
  sectors: SectorBucket[]; // sorted by value, desc
  rules: RiskRules;
}
