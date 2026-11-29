// A complete, self-consistent EXAMPLE portfolio used by "Example" mode so the
// app can be demoed to others without exposing real values. Every view is
// exercised: all option kinds (with full greeks + underlying live/close so
// Simulate and Top Movers work), equities enriched with covered-call ladders,
// gamma walls, Bollinger σ and 7-day price history, crypto, a value history,
// two accounts (so the account switcher shows), and closed round-trips in each
// bucket spread across recent months. Tickers are drawn from the approved
// universe so the CSP board / research / holdings-overlap flags look authentic.
// Numbers are invented but internally consistent (the summary adds up).
import type {
  Snapshot,
  ClosedCSPFile,
  ClosedLeapFile,
  ClosedCoveredFile,
  ClosedSpreadFile,
  ClosedStockFile,
  SectorEntry,
  SectorsFile,
} from "./types";
import { buildChartData, type ChartData } from "./chart-indicators";
import { EXAMPLE_CLOSES, EXAMPLE_EARNINGS } from "./example-market";

const ACC = "EX000000"; // primary margin account
const IRA = "EX000001"; // second account, to exercise the account switcher

// Dates are derived from today rather than written down, so the demo always reads
// as a snapshot of right now: expirations stay in the future, days-to-expiry and
// annualized yields stay sensible, and the closed trades stay recent. Hardcoding
// them means the whole dataset silently rots the moment the calendar passes it.
const DAY_MS = 86_400_000;
const isoDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
const NOW_ISO = new Date().toISOString();

export const exampleSnapshot: Snapshot = {
  meta: {
    generatedAt: NOW_ISO,
    pricesAsOf: `${isoDay(0)} close`,
    source: "example",
    coveredCallsNextAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  },
  accounts: [
    { id: ACC, mask: "••••0000", type: "margin", brokerageType: "individual", nickname: "Individual", isDefault: true },
    { id: IRA, mask: "••••0001", type: "cash", brokerageType: "individual", nickname: "Roth IRA", isDefault: false },
  ],
  data: {
    [ACC]: {
      // equityValue tracks the holdings below (qty x price), and the four buckets sum
      // to totalValue so the allocation donut reconciles.
      //
      // totalValue is set so free cash lands near 20% of the account: the app derives
      // that slice as total minus everything deployed (equities, LEAP/hedge value, CSP
      // collateral, spread risk, crypto), which here comes to ~414k. The cash line
      // itself also covers the ~192k of collateral those thirteen puts secure — a
      // cash-secured book that showed less cash than collateral would misrepresent it.
      summary: {
        totalValue: 517435,
        equityValue: 178104,
        optionsValue: 22755,
        cryptoValue: 18289,
        cash: 298287,
        buyingPower: 271000,
        optionsBuyingPower: 362000,
      },
      // Prices are a real market reading, so the demo shows plausible levels rather
      // than invented ones. Cost bases are chosen to give a mix of winners and
      // losers — SOFI and IREN sit underwater, which the P&L and Stocks pages should
      // both be able to show.
      equities: [
        // ≥100 sh carry covered-call ladders whose strikes sit ABOVE cost basis, so
        // the Stocks "write a call" green flag lights up for the ones with no CC
        // written yet. AAPL has one open (see options), so it shows a CC count instead.
        {
          symbol: "AAPL", name: "Apple", qty: 200, avgCost: 277, price: 358.54, dayChange: 2.96, bbSigma: 0.4,
          priceHistory: [352.45, 349.21, 342.56, 349.08, 354.07, 355.58, 358.54],
          gamma: { flip: 365, callWall: 385, putWall: 350, net: "pos" },
          coveredCalls: [
            { targetDte: 14, dte: 14, strike: 365, delta: 0.31, mark: 4.02, premPct: 1.12, annPct: 29, oi: 30100, bbSigma: 1.2 },
            { targetDte: 21, dte: 21, strike: 375, delta: 0.27, mark: 5.41, premPct: 1.51, annPct: 26, oi: 22400, bbSigma: 1.6 },
            { targetDte: 30, dte: 30, strike: 385, delta: 0.24, mark: 6.95, premPct: 1.94, annPct: 24, oi: 41800, bbSigma: 2.0 },
          ],
        },
        {
          // Underwater against a 17.50 basis — the ladder's strikes still clear cost, so
          // a call written here would exit at a gain even though the position is red.
          symbol: "SOFI", name: "SoFi Technologies", qty: 500, avgCost: 17.5, price: 13.37, dayChange: 0.30, bbSigma: -0.8,
          priceHistory: [14.11, 13.53, 12.48, 13.09, 12.86, 13.07, 13.37],
          gamma: { flip: 13.5, callWall: 16, putWall: 12, net: "pos" },
          coveredCalls: [
            { targetDte: 14, dte: 14, strike: 18.5, delta: 0.14, mark: 0.13, premPct: 0.97, annPct: 25, oi: 41200, bbSigma: 2.3 },
            { targetDte: 21, dte: 21, strike: 19, delta: 0.12, mark: 0.16, premPct: 1.20, annPct: 21, oi: 55800, bbSigma: 2.7 },
            { targetDte: 30, dte: 30, strike: 19.5, delta: 0.11, mark: 0.24, premPct: 1.80, annPct: 22, oi: 55800, bbSigma: 3.0 },
          ],
        },
        {
          symbol: "GLW", name: "Corning", qty: 200, avgCost: 83, price: 105.08, dayChange: 4.84, bbSigma: 0.6,
          priceHistory: [108.15, 105.97, 94.38, 108.31, 101.87, 100.24, 105.08],
          gamma: { flip: 105, callWall: 115, putWall: 97.5, net: "pos" },
          coveredCalls: [
            { targetDte: 14, dte: 14, strike: 107.5, delta: 0.32, mark: 2.63, premPct: 2.50, annPct: 65, oi: 8400, bbSigma: 1.1 },
            { targetDte: 21, dte: 21, strike: 112.5, delta: 0.27, mark: 2.70, premPct: 2.57, annPct: 45, oi: 5100, bbSigma: 1.6 },
            { targetDte: 30, dte: 30, strike: 115, delta: 0.23, mark: 3.48, premPct: 3.31, annPct: 40, oi: 6700, bbSigma: 2.1 },
          ],
        },
        {
          // Also underwater — the ladder's strikes above basis are the ones that
          // matter here, which exercises the "above avg cost" styling.
          symbol: "IREN", name: "IREN", qty: 400, avgCost: 15.5, price: 13.61, dayChange: 0.76, bbSigma: -0.9,
          priceHistory: [15.24, 14.41, 11.82, 14.64, 12.95, 12.85, 13.61],
          gamma: { flip: 13.5, callWall: 15.5, putWall: 12, net: "neg" },
          coveredCalls: [
            { targetDte: 14, dte: 14, strike: 16.5, delta: 0.24, mark: 0.31, premPct: 2.28, annPct: 59, oi: 14200, bbSigma: 1.6 },
            { targetDte: 21, dte: 21, strike: 17, delta: 0.20, mark: 0.42, premPct: 3.09, annPct: 54, oi: 9800, bbSigma: 2.0 },
            { targetDte: 30, dte: 30, strike: 18, delta: 0.17, mark: 0.53, premPct: 3.89, annPct: 47, oi: 7300, bbSigma: 2.4 },
          ],
        },
        {
          symbol: "PLTR", name: "Palantir", qty: 200, avgCost: 143, price: 172.17, dayChange: 8.58, bbSigma: 1.4,
          priceHistory: [156.67, 153.68, 143.49, 159.36, 161.18, 163.59, 172.17],
          gamma: { flip: 175, callWall: 195, putWall: 155, net: "pos" },
          coveredCalls: [
            { targetDte: 14, dte: 14, strike: 185, delta: 0.30, mark: 3.90, premPct: 2.27, annPct: 59, oi: 22100, bbSigma: 1.5 },
            { targetDte: 21, dte: 21, strike: 190, delta: 0.27, mark: 4.76, premPct: 2.76, annPct: 48, oi: 31400, bbSigma: 1.9 },
            { targetDte: 30, dte: 30, strike: 195, delta: 0.24, mark: 5.84, premPct: 3.39, annPct: 41, oi: 18900, bbSigma: 2.2 },
          ],
        },
        // < 100 sh: no covered-call ladder (exercises the "can't write a call" path).
        { symbol: "MU", name: "Micron Technology", qty: 60, avgCost: 522, price: 646.95, dayChange: 45.70, bbSigma: 0.8, priceHistory: [705.27, 690.44, 594.51, 707.70, 629.79, 601.25, 646.95] },
      ],
      crypto: [
        { symbol: "BTC", name: "Bitcoin", qty: 0.25, avgCost: 38000, price: 59866 },
        { symbol: "ETH", name: "Ethereum", qty: 2, avgCost: 1300, price: 1661 },
      ],
      // One of every OptionKind. underlyingLive ≠ underlyingClose so Simulate is
      // enabled; dayValueChange + underlyingChange feed Top Movers; shorts carry
      // chanceOfProfitShort; CSPs carry erDate so the -ER flag shows.
      // The CSPs are written so all three insight buckets have something in them —
      // the At risk / Rollable / Hold filter chips are a big part of this screen:
      //   SOFI, IREN — most premium harvested, remaining yield annualizes under 25% → "Rollable"
      //   MU         — through the strike on delta                                 → "Assignment risk"
      //   CDE, INTC, GLW, CLS, TSM — premium still working, well OTM               → "Hold"
      options: [
        { id: "ex-o1", kind: "csp", symbol: "SOFI", optionType: "put", side: "short", qty: 1, strike: 12, expiration: isoDay(20), entryPerShare: 0.41, mark: 0.08, delta: -0.12, gamma: 0.10, vega: 0.02, theta: 0.012, iv: 0.58, breakeven: 11.59, underlyingPrice: 13.37, underlyingChange: 0.30, underlyingClose: 13.07, underlyingLive: 13.37, dayValueChange: 3.6, bbSigma: -1.4, chanceOfProfitShort: 0.88, openedAt: isoDay(-38), erDate: EXAMPLE_EARNINGS.SOFI },
        { id: "ex-o2", kind: "csp", symbol: "MU", optionType: "put", side: "short", qty: 1, strike: 670, expiration: isoDay(27), entryPerShare: 18.19, mark: 28.68, delta: -0.56, gamma: 0.003, vega: 0.86, theta: 0.70, iv: 0.62, breakeven: 651.81, underlyingPrice: 646.95, underlyingChange: 45.70, underlyingClose: 601.25, underlyingLive: 646.95, dayValueChange: 2559.2, bbSigma: -0.9, chanceOfProfitShort: 0.44, openedAt: isoDay(-43), erDate: EXAMPLE_EARNINGS.MU },
        { id: "ex-o3", kind: "csp", symbol: "CDE", optionType: "put", side: "short", qty: 1, strike: 11.5, expiration: isoDay(34), entryPerShare: 0.44, mark: 0.31, delta: -0.22, gamma: 0.08, vega: 0.03, theta: 0.007, iv: 0.61, breakeven: 11.06, underlyingPrice: 12.76, underlyingChange: 1.01, underlyingClose: 11.75, underlyingLive: 12.76, dayValueChange: 22.2, bbSigma: -0.5, chanceOfProfitShort: 0.78, openedAt: isoDay(-32), erDate: EXAMPLE_EARNINGS.CDE },
        { id: "ex-o11", kind: "csp", symbol: "IREN", optionType: "put", side: "short", qty: 1, strike: 12, expiration: isoDay(13), entryPerShare: 0.27, mark: 0.04, delta: -0.09, gamma: 0.07, vega: 0.01, theta: 0.01, iv: 0.74, breakeven: 11.73, underlyingPrice: 13.61, underlyingChange: 0.76, underlyingClose: 12.85, underlyingLive: 13.61, dayValueChange: 6.8, bbSigma: -1.7, chanceOfProfitShort: 0.91, openedAt: isoDay(-29), erDate: EXAMPLE_EARNINGS.IREN },
        { id: "ex-o12", kind: "csp", symbol: "INTC", optionType: "put", side: "short", qty: 1, strike: 55, expiration: isoDay(27), entryPerShare: 1.50, mark: 1.07, delta: -0.28, gamma: 0.02, vega: 0.10, theta: 0.03, iv: 0.51, breakeven: 53.50, underlyingPrice: 57.40, underlyingChange: 2.93, underlyingClose: 54.47, underlyingLive: 57.40, dayValueChange: 82.0, bbSigma: -0.7, chanceOfProfitShort: 0.72, openedAt: isoDay(-19), erDate: EXAMPLE_EARNINGS.INTC },
        { id: "ex-o13", kind: "csp", symbol: "GLW", optionType: "put", side: "short", qty: 1, strike: 97.5, expiration: isoDay(41), entryPerShare: 3.90, mark: 3.03, delta: -0.25, gamma: 0.009, vega: 0.24, theta: 0.06, iv: 0.36, breakeven: 93.60, underlyingPrice: 105.08, underlyingChange: 4.84, underlyingClose: 100.24, underlyingLive: 105.08, dayValueChange: 121.0, bbSigma: -0.6, chanceOfProfitShort: 0.75, openedAt: isoDay(-12), erDate: EXAMPLE_EARNINGS.GLW },
        { id: "ex-o14", kind: "csp", symbol: "CLS", optionType: "put", side: "short", qty: 1, strike: 190, expiration: isoDay(34), entryPerShare: 7.67, mark: 5.98, delta: -0.27, gamma: 0.007, vega: 0.35, theta: 0.13, iv: 0.57, breakeven: 182.33, underlyingPrice: 203.24, underlyingChange: 11.29, underlyingClose: 191.95, underlyingLive: 203.24, dayValueChange: 304.8, bbSigma: -0.5, chanceOfProfitShort: 0.73, openedAt: isoDay(-24), erDate: EXAMPLE_EARNINGS.CLS },
        // A second cohort of CSPs on larger-cap names, so the screen shows the range
        // of strike sizes a real book carries rather than only small-dollar tickers.
        { id: "ex-o15", kind: "csp", symbol: "AMAT", optionType: "put", side: "short", qty: 1, strike: 305, expiration: isoDay(28), entryPerShare: 9.34, mark: 10.61, delta: -0.31, gamma: 0.006, vega: 0.45, theta: 0.32, iv: 0.38, breakeven: 295.66, underlyingPrice: 322.04, underlyingChange: 10.86, underlyingClose: 311.18, underlyingLive: 322.04, dayValueChange: 336.7, bbSigma: -0.5, chanceOfProfitShort: 0.69, openedAt: isoDay(-9), erDate: EXAMPLE_EARNINGS.AMAT },
        { id: "ex-o16", kind: "csp", symbol: "COHR", optionType: "put", side: "short", qty: 1, strike: 220, expiration: isoDay(21), entryPerShare: 7.40, mark: 14.59, delta: -0.42, gamma: 0.011, vega: 0.33, theta: 0.32, iv: 0.52, breakeven: 212.60, underlyingPrice: 223.79, underlyingChange: 27.60, underlyingClose: 196.19, underlyingLive: 223.79, dayValueChange: 1159.2, bbSigma: -1.1, chanceOfProfitShort: 0.58, openedAt: isoDay(-14), erDate: EXAMPLE_EARNINGS.COHR },
        { id: "ex-o17", kind: "csp", symbol: "LRCX", optionType: "put", side: "short", qty: 1, strike: 180, expiration: isoDay(21), entryPerShare: 5.94, mark: 6.54, delta: -0.33, gamma: 0.009, vega: 0.34, theta: 0.25, iv: 0.41, breakeven: 174.06, underlyingPrice: 192.69, underlyingChange: 7.68, underlyingClose: 185.01, underlyingLive: 192.69, dayValueChange: 253.4, bbSigma: -0.3, chanceOfProfitShort: 0.67, openedAt: isoDay(-11), erDate: EXAMPLE_EARNINGS.LRCX },
        { id: "ex-o18", kind: "csp", symbol: "CRDO", optionType: "put", side: "short", qty: 1, strike: 105, expiration: isoDay(14), entryPerShare: 3.60, mark: 5.49, delta: -0.30, gamma: 0.011, vega: 0.22, theta: 0.83, iv: 0.68, breakeven: 101.40, underlyingPrice: 115.57, underlyingChange: 8.78, underlyingClose: 106.79, underlyingLive: 115.57, dayValueChange: 263.4, bbSigma: -0.7, chanceOfProfitShort: 0.70, openedAt: isoDay(-7), erDate: EXAMPLE_EARNINGS.CRDO },
        // Through its strike — lands in the Assignment-risk bucket.
        { id: "ex-o19", kind: "csp", symbol: "CCL", optionType: "put", side: "short", qty: 1, strike: 29, expiration: isoDay(28), entryPerShare: 0.59, mark: 1.43, delta: -0.53, gamma: 0.07, vega: 0.04, theta: 0.03, iv: 0.44, breakeven: 28.41, underlyingPrice: 28.15, underlyingChange: 0.15, underlyingClose: 28.00, underlyingLive: 28.15, dayValueChange: 7.9, bbSigma: -1.5, chanceOfProfitShort: 0.47, openedAt: isoDay(-16), erDate: EXAMPLE_EARNINGS.CCL },
        // Most of the premium already harvested — remaining yield annualizes ~22%, so
        // this one reads as Rollable.
        { id: "ex-o20", kind: "csp", symbol: "DRAM", optionType: "put", side: "short", qty: 1, strike: 31, expiration: isoDay(28), entryPerShare: 0.99, mark: 0.54, delta: -0.13, gamma: 0.03, vega: 0.04, theta: 0.03, iv: 0.56, breakeven: 30.01, underlyingPrice: 37.57, underlyingChange: 2.74, underlyingClose: 34.83, underlyingLive: 37.57, dayValueChange: 35.6, bbSigma: -1.3, chanceOfProfitShort: 0.87, openedAt: isoDay(-22), erDate: null },
        // Five contracts against the 500 SOFI shares — fully covered. The strike sits
        // below the 17.50 cost basis, so the Stocks page will show it as a call written
        // under water rather than one that exits at a gain.
        { id: "ex-o21", kind: "covered-call", symbol: "SOFI", optionType: "call", side: "short", qty: 5, strike: 14.5, expiration: isoDay(20), entryPerShare: 0.48, mark: 0.32, delta: 0.28, gamma: 0.08, vega: 0.02, theta: 0.009, iv: 0.55, breakeven: 14.98, underlyingPrice: 13.37, underlyingChange: 0.30, underlyingClose: 13.07, underlyingLive: 13.37, dayValueChange: -42.0, bbSigma: 1.9, chanceOfProfitShort: 0.72, openedAt: isoDay(-13) },
        { id: "ex-o4", kind: "leap-call", symbol: "NVDA", optionType: "call", side: "long", qty: 2, strike: 125, expiration: isoDay(146), entryPerShare: 24.32, mark: 33.97, delta: 0.71, gamma: 0.006, vega: 0.56, theta: -0.06, iv: 0.47, breakeven: 149.32, underlyingPrice: 150.49, underlyingChange: 1.19, underlyingClose: 149.30, underlyingLive: 150.49, dayValueChange: 169.0, bbSigma: 0.7, openedAt: isoDay(-194) },
        { id: "ex-o5", kind: "leap-put-hedge", symbol: "SMH", optionType: "put", side: "long", qty: 1, strike: 405, expiration: isoDay(209), entryPerShare: 23.54, mark: 18.68, delta: -0.31, gamma: 0.003, vega: 1.09, theta: -0.08, iv: 0.29, breakeven: 381.46, underlyingPrice: 440.06, underlyingChange: 17.60, underlyingClose: 422.46, underlyingLive: 440.06, dayValueChange: -545.6, bbSigma: 0.9, openedAt: isoDay(-143) },
        { id: "ex-o6", kind: "covered-call", symbol: "AAPL", optionType: "call", side: "short", qty: 2, strike: 365, expiration: isoDay(20), entryPerShare: 6.03, mark: 4.29, delta: 0.32, gamma: 0.007, vega: 0.44, theta: 0.13, iv: 0.26, breakeven: 371.03, underlyingPrice: 358.54, underlyingChange: 2.96, underlyingClose: 355.58, underlyingLive: 358.54, dayValueChange: -189.4, bbSigma: 1.5, chanceOfProfitShort: 0.68, openedAt: isoDay(-35) },
        { id: "ex-o7", kind: "put-spread", symbol: "GOOGL", optionType: "put", side: "short", qty: 1, strike: 260, expiration: isoDay(34), entryPerShare: 9.27, mark: 6.55, delta: -0.31, gamma: 0.006, vega: 0.49, theta: 0.13, iv: 0.31, breakeven: 250.73, underlyingPrice: 274.96, underlyingChange: 1.86, underlyingClose: 273.10, underlyingLive: 274.96, dayValueChange: 57.7, bbSigma: 0.4, chanceOfProfitShort: 0.69, openedAt: isoDay(-39) },
        { id: "ex-o8", kind: "put-spread", symbol: "GOOGL", optionType: "put", side: "long", qty: 1, strike: 250, expiration: isoDay(34), entryPerShare: 5.25, mark: 3.57, delta: -0.19, gamma: 0.005, vega: 0.38, theta: -0.09, iv: 0.33, breakeven: 244.75, underlyingPrice: 274.96, underlyingChange: 1.86, underlyingClose: 273.10, underlyingLive: 274.96, dayValueChange: -35.3, bbSigma: 0.1, openedAt: isoDay(-39) },
        { id: "ex-o9", kind: "call-spread", symbol: "NVDA", optionType: "call", side: "short", qty: 2, strike: 160, expiration: isoDay(34), entryPerShare: 5.48, mark: 4.50, delta: 0.38, gamma: 0.009, vega: 0.37, theta: 0.09, iv: 0.45, breakeven: 165.48, underlyingPrice: 150.49, underlyingChange: 1.19, underlyingClose: 149.30, underlyingLive: 150.49, dayValueChange: -90.4, bbSigma: 0.7, chanceOfProfitShort: 0.62, openedAt: isoDay(-51) },
        { id: "ex-o10", kind: "call-spread", symbol: "NVDA", optionType: "call", side: "long", qty: 2, strike: 170, expiration: isoDay(34), entryPerShare: 3.33, mark: 2.64, delta: 0.27, gamma: 0.007, vega: 0.32, theta: -0.07, iv: 0.47, breakeven: 173.33, underlyingPrice: 150.49, underlyingChange: 1.19, underlyingClose: 149.30, underlyingLive: 150.49, dayValueChange: 64.3, bbSigma: 0.7, openedAt: isoDay(-51) },
        // The hedge book, for the Hedge Desk: index puts, bought put spreads and a VIX
        // call spread, one on each rung of the playbook's cash-in ladder so every kind
        // of recommendation shows. SMH was between the 540s and the 630s when these were
        // bought and is at 440 now, which is why the chip hedges are the ones paying.
        //   SMH 500/455 spread — worth 89% of its width            → "Sell all of it"
        //   QQQ 665/625 spread — worth 2.2× its cost               → "Sell half"
        //   SMH 430 put        — worth 2.4× its cost               → "Sell 30%"
        //   QQQ 660/630 spread — paying, 9 days left               → "Roll it out a month"
        //   QQQ 625 put        — near worthless, 8 days left       → "Let it expire"
        //   QQQ 575 put, SMH 405 put (above), VIX 30/45 call spread → "Hold"
        // Together they are up a little over 2.5% of the account, so the account-level
        // exit fires too.
        { id: "ex-h1", kind: "put-spread", symbol: "SMH", optionType: "put", side: "long", qty: 4, strike: 500, expiration: isoDay(18), entryPerShare: 20.54, mark: 61.61, delta: -0.97, gamma: 0.001, vega: 0.06, theta: -0.02, iv: 0.37, breakeven: 479.46, underlyingPrice: 440.06, underlyingChange: 17.60, underlyingClose: 422.46, underlyingLive: 440.06, dayValueChange: -6828.8, bbSigma: 2.6, openedAt: isoDay(-40) },
        { id: "ex-h2", kind: "put-spread", symbol: "SMH", optionType: "put", side: "short", qty: 4, strike: 455, expiration: isoDay(18), entryPerShare: 10.07, mark: 21.44, delta: -0.62, gamma: 0.010, vega: 0.35, theta: 0.32, iv: 0.35, breakeven: 444.93, underlyingPrice: 440.06, underlyingChange: 17.60, underlyingClose: 422.46, underlyingLive: 440.06, dayValueChange: 4364.8, bbSigma: 0.6, chanceOfProfitShort: 0.36, openedAt: isoDay(-40) },
        { id: "ex-h3", kind: "put-spread", symbol: "QQQ", optionType: "put", side: "long", qty: 2, strike: 665, expiration: isoDay(30), entryPerShare: 16.96, mark: 23.03, delta: -0.62, gamma: 0.010, vega: 0.70, theta: -0.19, iv: 0.19, breakeven: 648.04, underlyingPrice: 650.99, underlyingChange: 17.06, underlyingClose: 633.93, underlyingLive: 650.99, dayValueChange: -2115.4, bbSigma: 0.9, openedAt: isoDay(-20) },
        { id: "ex-h4", kind: "put-spread", symbol: "QQQ", optionType: "put", side: "short", qty: 2, strike: 625, expiration: isoDay(30), entryPerShare: 8.48, mark: 4.69, delta: -0.19, gamma: 0.007, vega: 0.55, theta: 0.15, iv: 0.22, breakeven: 616.52, underlyingPrice: 650.99, underlyingChange: 17.06, underlyingClose: 633.93, underlyingLive: 650.99, dayValueChange: 648.3, bbSigma: -1.6, chanceOfProfitShort: 0.82, openedAt: isoDay(-20) },
        { id: "ex-h5", kind: "leap-put-hedge", symbol: "SMH", optionType: "put", side: "long", qty: 1, strike: 430, expiration: isoDay(35), entryPerShare: 7.21, mark: 17.63, delta: -0.40, gamma: 0.008, vega: 0.53, theta: -0.25, iv: 0.36, breakeven: 422.79, underlyingPrice: 440.06, underlyingChange: 17.60, underlyingClose: 422.46, underlyingLive: 440.06, dayValueChange: -704.0, bbSigma: -0.4, openedAt: isoDay(-55) },
        { id: "ex-h6", kind: "put-spread", symbol: "QQQ", optionType: "put", side: "long", qty: 1, strike: 660, expiration: isoDay(9), entryPerShare: 12.79, mark: 12.30, delta: -0.72, gamma: 0.017, vega: 0.34, theta: -0.32, iv: 0.18, breakeven: 647.21, underlyingPrice: 650.99, underlyingChange: 17.06, underlyingClose: 633.93, underlyingLive: 650.99, dayValueChange: -1228.3, bbSigma: 0.6, openedAt: isoDay(-36) },
        { id: "ex-h7", kind: "put-spread", symbol: "QQQ", optionType: "put", side: "short", qty: 1, strike: 630, expiration: isoDay(9), entryPerShare: 3.71, mark: 0.80, delta: -0.12, gamma: 0.009, vega: 0.19, theta: 0.17, iv: 0.21, breakeven: 626.29, underlyingPrice: 650.99, underlyingChange: 17.06, underlyingClose: 633.93, underlyingLive: 650.99, dayValueChange: 204.7, bbSigma: -1.1, chanceOfProfitShort: 0.89, openedAt: isoDay(-36) },
        { id: "ex-h8", kind: "leap-put-hedge", symbol: "QQQ", optionType: "put", side: "long", qty: 1, strike: 625, expiration: isoDay(8), entryPerShare: 6.09, mark: 0.41, delta: -0.04, gamma: 0.003, vega: 0.08, theta: -0.07, iv: 0.23, breakeven: 618.91, underlyingPrice: 650.99, underlyingChange: 17.06, underlyingClose: 633.93, underlyingLive: 650.99, dayValueChange: -68.2, bbSigma: -1.6, openedAt: isoDay(-37) },
        { id: "ex-h9", kind: "leap-put-hedge", symbol: "QQQ", optionType: "put", side: "long", qty: 1, strike: 575, expiration: isoDay(75), entryPerShare: 6.71, mark: 5.25, delta: -0.10, gamma: 0.002, vega: 0.67, theta: -0.05, iv: 0.24, breakeven: 568.29, underlyingPrice: 650.99, underlyingChange: 17.06, underlyingClose: 633.93, underlyingLive: 650.99, dayValueChange: -170.6, bbSigma: -4.2, openedAt: isoDay(-15) },
        { id: "ex-h10", kind: "call-spread", symbol: "VIX", optionType: "call", side: "long", qty: 3, strike: 30, expiration: isoDay(24), entryPerShare: 3.74, mark: 2.53, delta: 0.24, gamma: 0.02, vega: 0.03, theta: -0.08, iv: 1.05, breakeven: 33.74, underlyingPrice: 23.81, underlyingChange: -4.48, underlyingClose: 28.29, underlyingLive: 23.81, dayValueChange: -322.6, bbSigma: 1.8, openedAt: isoDay(-10) },
        { id: "ex-h11", kind: "call-spread", symbol: "VIX", optionType: "call", side: "short", qty: 3, strike: 45, expiration: isoDay(24), entryPerShare: 1.39, mark: 1.18, delta: 0.09, gamma: 0.01, vega: 0.02, theta: 0.05, iv: 1.32, breakeven: 46.39, underlyingPrice: 23.81, underlyingChange: -4.48, underlyingClose: 28.29, underlyingLive: 23.81, dayValueChange: 121.0, bbSigma: 4.1, chanceOfProfitShort: 0.93, openedAt: isoDay(-10) },
      ],
      valueHistory: [
        { label: "Jul", value: 150000 },
        { label: "Aug", value: 158000 },
        { label: "Sep", value: 152000 },
        { label: "Oct", value: 165000 },
        { label: "Nov", value: 172000 },
        { label: "Dec", value: 169000 },
        { label: "Jan", value: 181000 },
        { label: "Feb", value: 188000 },
        { label: "Mar", value: 179000 },
        { label: "Apr", value: 186000 },
        { label: "May", value: 189000 },
        { label: "Jun", value: 191610 },
      ],
    },
    [IRA]: {
      // A cash account: the cash line has to cover the $33,500 its one put secures,
      // or the reserve math reads a Roth IRA as borrowing. Free cash is the $10,000
      // left over, about 12% of the account.
      summary: {
        totalValue: 85397,
        equityValue: 42743,
        optionsValue: -846,
        cryptoValue: 0,
        cash: 43500,
        buyingPower: 10000,
        optionsBuyingPower: 10000,
      },
      equities: [
        { symbol: "GOOGL", name: "Alphabet", qty: 100, avgCost: 205, price: 274.96, dayChange: 1.86, bbSigma: 0.4, priceHistory: [282.44, 272.66, 265.29, 282.10, 279.05, 273.10, 274.96], gamma: { flip: 275, callWall: 290, putWall: 260, net: "pos" }, coveredCalls: [ { targetDte: 21, dte: 21, strike: 290, delta: 0.28, mark: 5.16, premPct: 1.88, annPct: 33, oi: 12800, bbSigma: 1.5 } ] },
        { symbol: "AMZN", name: "Amazon", qty: 60, avgCost: 192, price: 254.12, dayChange: 9.69, bbSigma: 0.5, priceHistory: [267.74, 257.37, 246.82, 255.39, 252.29, 244.43, 254.12] },
      ],
      options: [
        { id: "ex-ira1", kind: "csp", symbol: "TSM", optionType: "put", side: "short", qty: 1, strike: 335, expiration: isoDay(27), entryPerShare: 10.50, mark: 8.46, delta: -0.26, gamma: 0.004, vega: 0.58, theta: 0.20, iv: 0.37, breakeven: 324.50, underlyingPrice: 353.34, underlyingChange: 11.00, underlyingClose: 342.34, underlyingLive: 353.34, dayValueChange: 286.0, bbSigma: -0.4, chanceOfProfitShort: 0.74, openedAt: isoDay(-36), erDate: EXAMPLE_EARNINGS.TSM },
      ],
      valueHistory: [
        { label: "Jan", value: 41000 },
        { label: "Feb", value: 43500 },
        { label: "Mar", value: 42200 },
        { label: "Apr", value: 45100 },
        { label: "May", value: 46800 },
        { label: "Jun", value: 48250 },
      ],
    },
  },
};

const META = { generatedAt: NOW_ISO, source: "example" as const };

// The closed round-trips below are rebuilt from the real tape by
// scripts/example-refresh/refresh-example.ps1: each strike sits a fixed distance
// from the close on the day the trade was opened, the premium is worked out from
// that, and the outcome is what the prices then did. A short option whose strike
// was crossed is bought back at that day's close, which is why a few are losses.
// The two closed hedges (ex-l4, ex-s4) are set by hand.
export const exampleCspFile: ClosedCSPFile = {
  meta: META,
  closed: [
    { id: "ex-c1", symbol: "SOFI", name: "SoFi Technologies", strike: 14, expiration: isoDay(-12), openedAt: isoDay(-47), closedAt: isoDay(-12), contracts: 2, creditPerShare: 0.22, creditReceived: 44, costToClose: 0, realizedPnl: 44, outcome: "expired", daysHeld: 35, collateral: 2800, returnOnCollateral: 0.0157, annualized: 0.164 },
    { id: "ex-c2", symbol: "MU", name: "Micron Technology", strike: 990, expiration: isoDay(-12), openedAt: isoDay(-57), closedAt: isoDay(-48), contracts: 1, creditPerShare: 21.38, creditReceived: 2138, costToClose: 4638, realizedPnl: -2500, outcome: "closed_loss", daysHeld: 9, collateral: 99000, returnOnCollateral: -0.0253, annualized: -1.024 },
    { id: "ex-c3", symbol: "NVDA", name: "NVIDIA", strike: 200, expiration: isoDay(-34), openedAt: isoDay(-77), closedAt: isoDay(-34), contracts: 1, creditPerShare: 2.98, creditReceived: 298, costToClose: 0, realizedPnl: 298, outcome: "expired", daysHeld: 43, collateral: 20000, returnOnCollateral: 0.0149, annualized: 0.126 },
    { id: "ex-c4", symbol: "SOFI", name: "SoFi Technologies", strike: 17, expiration: isoDay(-75), openedAt: isoDay(-110), closedAt: isoDay(-75), contracts: 3, creditPerShare: 0.4, creditReceived: 120, costToClose: 0, realizedPnl: 120, outcome: "expired", daysHeld: 35, collateral: 5100, returnOnCollateral: 0.0235, annualized: 0.245 },
    { id: "ex-c5", symbol: "CLS", name: "Celestica", strike: 275, expiration: isoDay(-62), openedAt: isoDay(-93), closedAt: isoDay(-69), contracts: 1, creditPerShare: 4.96, creditReceived: 496, costToClose: 5, realizedPnl: 491, outcome: "closed_profit", daysHeld: 24, collateral: 27500, returnOnCollateral: 0.0179, annualized: 0.272 },
    { id: "ex-c6", symbol: "INTC", name: "Intel", strike: 87.5, expiration: isoDay(-57), openedAt: isoDay(-85), closedAt: isoDay(-57), contracts: 4, creditPerShare: 1.4, creditReceived: 560, costToClose: 0, realizedPnl: 560, outcome: "expired", daysHeld: 28, collateral: 35000, returnOnCollateral: 0.016, annualized: 0.209 },
    { id: "ex-c7", symbol: "IREN", name: "IREN", strike: 33, expiration: isoDay(-57), openedAt: isoDay(-92), closedAt: isoDay(-64), contracts: 3, creditPerShare: 0.96, creditReceived: 288, costToClose: 15, realizedPnl: 273, outcome: "closed_profit", daysHeld: 28, collateral: 9900, returnOnCollateral: 0.0276, annualized: 0.359 },
    { id: "ex-c8", symbol: "GLW", name: "Corning", strike: 122.5, expiration: isoDay(-6), openedAt: isoDay(-40), closedAt: isoDay(-25), contracts: 2, creditPerShare: 1.88, creditReceived: 376, costToClose: 1208, realizedPnl: -832, outcome: "closed_loss", daysHeld: 15, collateral: 24500, returnOnCollateral: -0.034, annualized: -0.826 },
  ],
};

export const exampleLeapFile: ClosedLeapFile = {
  meta: META,
  closed: [
    { id: "ex-l1", symbol: "NVDA", name: "NVIDIA", optionType: "call", strike: 170, expiration: isoDay(-66), openedAt: isoDay(-215), closedAt: isoDay(-90), contracts: 1, entryPerShare: 51.68, costBasis: 5168, proceeds: 5097, realizedPnl: -71, outcome: "closed_loss", daysHeld: 125, returnPct: -0.014, annualized: -0.04 },
    { id: "ex-l2", symbol: "GOOGL", name: "Alphabet", optionType: "call", strike: 285, expiration: isoDay(146), openedAt: isoDay(-179), closedAt: isoDay(-110), contracts: 1, entryPerShare: 93.78, costBasis: 9378, proceeds: 7753, realizedPnl: -1625, outcome: "closed_loss", daysHeld: 69, returnPct: -0.173, annualized: -0.92 },
    { id: "ex-l3", symbol: "AAPL", name: "Apple", optionType: "call", strike: 225, expiration: isoDay(118), openedAt: isoDay(-170), closedAt: isoDay(-78), contracts: 1, entryPerShare: 75.15, costBasis: 7515, proceeds: 10922, realizedPnl: 3407, outcome: "closed_profit", daysHeld: 92, returnPct: 0.453, annualized: 1.8 },
    // An index put that ran out worthless: the Hedge Desk counts it as a hedge that cost its premium.
    { id: "ex-l4", symbol: "QQQ", name: "Invesco QQQ Trust", optionType: "put", strike: 660, expiration: isoDay(-30), openedAt: isoDay(-118), closedAt: isoDay(-30), contracts: 1, entryPerShare: 6.4, costBasis: 640, proceeds: 0, realizedPnl: -640, outcome: "expired", daysHeld: 88, returnPct: -1, annualized: -1 },
  ],
};

export const exampleCoveredFile: ClosedCoveredFile = {
  meta: META,
  closed: [
    { id: "ex-cc1", symbol: "AAPL", name: "Apple", strike: 375, expiration: isoDay(-11), openedAt: isoDay(-42), closedAt: isoDay(-11), contracts: 2, creditPerShare: 2.1, creditReceived: 420, costToClose: 0, realizedPnl: 420, outcome: "expired", daysHeld: 31, returnOnNotional: 0.0056, annualized: 0.066 },
    { id: "ex-cc2", symbol: "CLS", name: "Celestica", strike: 365, expiration: isoDay(-25), openedAt: isoDay(-48), closedAt: isoDay(-25), contracts: 1, creditPerShare: 4.73, creditReceived: 473, costToClose: 0, realizedPnl: 473, outcome: "expired", daysHeld: 23, returnOnNotional: 0.013, annualized: 0.206 },
    { id: "ex-cc3", symbol: "NVDA", name: "NVIDIA", strike: 245, expiration: isoDay(-52), openedAt: isoDay(-82), closedAt: isoDay(-67), contracts: 1, creditPerShare: 2.02, creditReceived: 202, costToClose: 65, realizedPnl: 137, outcome: "closed_profit", daysHeld: 15, returnOnNotional: 0.0056, annualized: 0.136 },
    { id: "ex-cc4", symbol: "INTC", name: "Intel", strike: 97.5, expiration: isoDay(-9), openedAt: isoDay(-34), closedAt: isoDay(-9), contracts: 2, creditPerShare: 0.93, creditReceived: 186, costToClose: 0, realizedPnl: 186, outcome: "expired", daysHeld: 25, returnOnNotional: 0.0095, annualized: 0.139 },
  ],
};

export const exampleSpreadFile: ClosedSpreadFile = {
  meta: META,
  closed: [
    { id: "ex-s1", symbol: "GOOGL", name: "Alphabet", optionType: "put", shortStrike: 320, longStrike: 300, width: 20, expiration: isoDay(-14), openedAt: isoDay(-52), closedAt: isoDay(-34), contracts: 1, isCredit: true, netCreditPerShare: 5.53, netOpen: 553, netClose: 915, realizedPnl: -362, maxRisk: 1447, outcome: "closed_loss", daysHeld: 18, returnOnRisk: -0.25, annualized: -5.07 },
    { id: "ex-s2", symbol: "NVDA", name: "NVIDIA", optionType: "call", shortStrike: 235, longStrike: 245, width: 10, expiration: isoDay(-58), openedAt: isoDay(-90), closedAt: isoDay(-65), contracts: 2, isCredit: true, netCreditPerShare: 2.89, netOpen: 578, netClose: 420, realizedPnl: 158, maxRisk: 1422, outcome: "closed_profit", daysHeld: 25, returnOnRisk: 0.111, annualized: 1.62 },
    { id: "ex-s3", symbol: "AAPL", name: "Apple", optionType: "put", shortStrike: 320, longStrike: 300, width: 20, expiration: isoDay(-21), openedAt: isoDay(-48), closedAt: isoDay(-21), contracts: 1, isCredit: true, netCreditPerShare: 5.76, netOpen: 576, netClose: 0, realizedPnl: 576, maxRisk: 1424, outcome: "closed_profit", daysHeld: 27, returnOnRisk: 0.404, annualized: 5.47 },
    // A bought (debit) put spread on QQQ, cashed in at a gain: a closed hedge, and half its profit goes back into the Hedge Desk's budget.
    { id: "ex-s4", symbol: "QQQ", name: "Invesco QQQ Trust", optionType: "put", shortStrike: 690, longStrike: 725, width: 35, expiration: isoDay(-5), openedAt: isoDay(-47), closedAt: isoDay(-12), contracts: 2, isCredit: false, netCreditPerShare: -7.4, netOpen: -1480, netClose: -3580, realizedPnl: 2100, maxRisk: 1480, outcome: "closed_profit", daysHeld: 35, returnOnRisk: 1.419, annualized: 14.8 },
  ],
};

export const exampleStockFile: ClosedStockFile = {
  meta: META,
  closed: [
    { id: "ex-st1", symbol: "NVDA", name: "NVIDIA", side: "long", shares: 100, avgOpen: 207.29, avgClose: 210.96, costBasis: 20729, proceeds: 21096, realizedPnl: 367, outcome: "closed_profit", openedAt: isoDay(-131), closedAt: isoDay(-36), daysHeld: 95, returnPct: 0.018, annualized: 0.07 },
    { id: "ex-st2", symbol: "MU", name: "Micron Technology", side: "long", shares: 10, avgOpen: 938.4, avgClose: 1074.89, costBasis: 9384, proceeds: 10749, realizedPnl: 1365, outcome: "closed_profit", openedAt: isoDay(-95), closedAt: isoDay(-57), daysHeld: 38, returnPct: 0.145, annualized: 1.4 },
    { id: "ex-st3", symbol: "AAPL", name: "Apple", side: "long", shares: 50, avgOpen: 308.91, avgClose: 352.45, costBasis: 15446, proceeds: 17623, realizedPnl: 2177, outcome: "closed_profit", openedAt: isoDay(-121), closedAt: isoDay(-11), daysHeld: 110, returnPct: 0.141, annualized: 0.47 },
    { id: "ex-st4", symbol: "SOFI", name: "SoFi Technologies", side: "long", shares: 300, avgOpen: 17.94, avgClose: 12.86, costBasis: 5382, proceeds: 3858, realizedPnl: -1524, outcome: "closed_loss", openedAt: isoDay(-109), closedAt: isoDay(-5), daysHeld: 104, returnPct: -0.283, annualized: -0.99 },
    { id: "ex-st5", symbol: "CLS", name: "Celestica", side: "long", shares: 60, avgOpen: 332.63, avgClose: 323.32, costBasis: 19958, proceeds: 19399, realizedPnl: -559, outcome: "closed_loss", openedAt: isoDay(-72), closedAt: isoDay(-46), daysHeld: 26, returnPct: -0.028, annualized: -0.39 },
  ],
};

// Ticker → sector map (data/sectors.json) for every name the example snapshot
// holds. Deliberately semiconductor-heavy so the Portfolio Risk screen's sector
// cap shows a real breach in the demo, and DRAM is left out so the
// "Unclassified" bucket and its override hint have something to show.
const sectorEntry = (sector: string | null, industry: string | null = null, quoteType = "EQUITY"): SectorEntry => ({
  sector,
  industry,
  quoteType,
  asof: NOW_ISO,
});
export const exampleSectors: SectorsFile = {
  asof: NOW_ISO,
  tickers: {
    AAPL: sectorEntry("Technology", "Consumer Electronics"),
    AMAT: sectorEntry("Technology", "Semiconductor Equipment & Materials"),
    AMZN: sectorEntry("Consumer Cyclical", "Internet Retail"),
    CCL: sectorEntry("Consumer Cyclical", "Travel Services"),
    CDE: sectorEntry("Basic Materials", "Gold"),
    CLS: sectorEntry("Technology", "Electronic Components"),
    COHR: sectorEntry("Technology", "Scientific & Technical Instruments"),
    CRDO: sectorEntry("Technology", "Semiconductors"),
    GLW: sectorEntry("Technology", "Electronic Components"),
    GOOGL: sectorEntry("Communication Services", "Internet Content & Information"),
    INTC: sectorEntry("Technology", "Semiconductors"),
    IREN: sectorEntry("Financial Services", "Capital Markets"),
    LRCX: sectorEntry("Technology", "Semiconductor Equipment & Materials"),
    MU: sectorEntry("Technology", "Semiconductors"),
    NVDA: sectorEntry("Technology", "Semiconductors"),
    PLTR: sectorEntry("Technology", "Software - Infrastructure"),
    SMH: sectorEntry("ETF / Index Fund", null, "ETF"),
    QQQ: sectorEntry("ETF / Index Fund", null, "ETF"),
    VIX: sectorEntry("ETF / Index Fund", null, "INDEX"),
    SOFI: sectorEntry("Financial Services", "Credit Services"),
    TSM: sectorEntry("Technology", "Semiconductors"),
  },
  overrides: {},
};

// Chart-a-Ticker chart (app/api/chart) demo data. The route never reaches out
// to Yahoo in example mode; it returns this internally-consistent
// series instead: real recent closes where the demo has them, on top of a walk seeded off the symbol so tickers
// look distinct rather than one line relabeled. Indicators are computed from
// the fake closes by the same code the real route uses.
const CHART_DAYS = 504; // ~2 trading years

function chartTradingDates(days: number): string[] {
  const dates: string[] = [];
  let offset = 0;
  while (dates.length < days) {
    offset -= 1;
    const d = new Date(Date.now() + offset * DAY_MS);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) dates.push(d.toISOString().slice(0, 10));
  }
  return dates.reverse();
}

function chartWalk(startValue: number, seedOffset: number, days: number): number[] {
  const values: number[] = [];
  let value = startValue;
  const amplitude = startValue * 0.012;
  for (let day = 0; day < days; day++) {
    const noise = Math.sin((day + seedOffset) * 0.35) * amplitude + Math.sin((day + seedOffset) * 1.3) * amplitude * 0.4;
    value = Math.max(startValue * 0.2, value * 1.0006 + noise);
    values.push(Math.round(value * 100) / 100);
  }
  return values;
}

export function exampleChartData(symbol: string): ChartData {
  const dates = chartTradingDates(CHART_DAYS);
  const seed = symbol.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const startValue = 40 + (seed % 200);
  let close = chartWalk(startValue, seed, CHART_DAYS);
  // Where real closes are on file, the recent stretch of the chart IS the real
  // tape, and the older synthetic part is scaled to run into it. The chart then
  // ends at the same price the rest of the demo quotes.
  const real = EXAMPLE_CLOSES[symbol];
  if (real?.length) {
    const tail = real.slice(-Math.min(real.length, CHART_DAYS - 1));
    const head = close.slice(0, CHART_DAYS - tail.length);
    const k = tail[0] / head[head.length - 1];
    close = [...head.map((v) => Math.round(v * k * 100) / 100), ...tail];
  }
  const open = close.map((c, i) => (i === 0 ? c : Math.round(close[i - 1] * (1 + Math.sin(i * 0.5) * 0.004) * 100) / 100));
  const high = close.map((c, i) => Math.round(Math.max(c, open[i]) * (1 + Math.abs(Math.sin(i * 0.9)) * 0.006) * 100) / 100);
  const low = close.map((c, i) => Math.round(Math.min(c, open[i]) * (1 - Math.abs(Math.cos(i * 0.9)) * 0.006) * 100) / 100);
  const spot = close[close.length - 1];
  return buildChartData(symbol, { dates, open, high, low, close }, {
    companyName: `${symbol} Corp (example)`,
    spotPrice: spot,
    callWall: Math.round((spot * 1.05) / 5) * 5,
    putWall: Math.round((spot * 0.95) / 5) * 5,
    gammaFlip: Math.round(spot * 1.01 * 100) / 100,
    asOf: NOW_ISO,
  });
}


