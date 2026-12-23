// Company data for Example mode's Taxes page: rounded, for illustration only.
import type { Fundamentals } from "./quality";

type Row = [name: string, sector: string, ...numbers: (number | null)[]];
const KEYS = [
  "price", "high52", "low52", "sma50", "sma200", "marketCap", "beta", "grossMargin",
  "operatingMargin", "profitMargin", "revenueGrowth", "earningsGrowth", "totalDebt", "totalCash", "ebitda", "freeCashflow",
  "forwardPE", "trailingPE", "targetMean", "targetLow", "targetHigh", "analysts",
] as const;

const ROWS: Record<string, Row> = {
  AMD: ["Advanced Micro Devices, Inc", "Technology", 481, 659, 188, 492, 454, 796000000000, 2.57, 0.56, 0.178, 0.168, 0.447, 0.938, 9210000000, 15800000000, 11100000000, 7360000000, 27.3, 103, 643, 500, 1250, 49],
  ANET: ["Arista Networks, Inc", "Technology", 231, 232, 115, 188, 174, 292000000000, 1.6, 0.629, 0.438, 0.4, 0.585, 0.821, 0, 14400000000, 5300000000, 3000000000, 38, 61.9, 250, 202, 305, 29],
  APH: ["Amphenol Corporation", "Technology", 78.2, 89.9, 59, 77.9, 76.2, 193000000000, 1.27, 0.392, 0.287, 0.18, 0.651, 0.612, 17900000000, 5300000000, 10900000000, 4300000000, 21.2, 34.6, 105, 85, 130, 19],
  APP: ["Applovin Corporation", "Communication Services", 496, 735, 225, 357, 404, 164000000000, 2.21, 0.888, 0.778, 0.659, 0.555, 0.755, 3520000000, 3170000000, 6040000000, 3720000000, 22.9, 33.3, 491, 347, 655, 34],
  AVGO: ["Broadcom Inc", "Technology", 398, 495, 278, 336, 369, 1900000000000, 1.5, 0.741, 0.517, 0.427, 0.967, 0.845, 58400000000, 29600000000, 63900000000, 33200000000, 12.9, 42.7, 502, 350, 690, 47],
  AXP: ["American Express Company", "Financial Services", 302, 386, 286, 313, 321, 202000000000, 1.07, 0.62, 0.194, 0.168, 0.113, 0.309, 60000000000, 43500000000, null, null, 14.9, 17, 364, 329, 425, 24],
  CSCO: ["Cisco Systems, Inc", "Technology", 132, 132, 72.8, 107, 106, 519000000000, 1.01, 0.641, 0.272, 0.223, 0.244, 0.583, 31500000000, 15900000000, 20700000000, 10400000000, 21.8, 35, 129, 109, 160, 24],
  FTNT: ["Fortinet, Inc", "Technology", 198, 201, 73.5, 155, 140, 146000000000, 1.01, 0.797, 0.329, 0.29, 0.205, 0.387, 560000000, 4800000000, 2750000000, 2490000000, 50.9, 64.9, 155, 110, 240, 37],
  FUTU: ["Futu Holdings Limited", "Financial Services", 91.5, 189, 80.5, 95.7, 114, 12800000000, 0.703, 0.935, 0.668, 0.457, 0.03, 0.018, 16100000000, 146000000000, null, null, 8, 26.5, 148, 103, 200, 19],
  GE: ["GE Aerospace", "Industrials", 355, 389, 269, 322, 325, 367000000000, 1.36, 0.301, 0.197, 0.173, 0.159, 0.089, 20600000000, 9800000000, 11600000000, 6330000000, 38.1, 40.7, 378, 245, 431, 22],
  HOOD: ["Robinhood Markets, Inc", "Financial Services", 75.4, 127, 61.3, 80.5, 90.2, 67900000000, 2.57, 0.91, 0.457, 0.39, 0.118, -0.164, 22600000000, 24800000000, null, null, 23.3, 34.6, 116, 59, 170, 32],
  JPM: ["JP Morgan Chase & Co", "Financial Services", 309, 366, 279, 326, 326, 821000000000, 1.03, 0, 0.448, 0.346, 0.102, 0.099, 1340000000000, 1590000000000, null, null, 12.1, 12.9, 370, 312, 425, 24],
  META: ["Meta Platforms, Inc", "Communication Services", 730, 780, 520, 650, 628, 1870000000000, 1.26, 0.81, 0.378, 0.311, 0.261, 2.65, 115000000000, 82400000000, 116000000000, 16800000000, 20.5, 24.9, 841, 685, 1050, 59],
  MSFT: ["Microsoft Corporation", "Technology", 459, 559, 349, 500, 450, 3410000000000, 1.06, 0.677, 0.471, 0.412, 0.188, 0.323, 134000000000, 64500000000, 206000000000, 2990000000, 19, 24, 635, 440, 870, 54],
  SHOP: ["Shopify Inc", "Technology", 178, 181, 94, 155, 134, 229000000000, 2.68, 0.475, 0.181, 0.15, 0.316, 0.795, 188000000, 4730000000, 2590000000, 1640000000, 72.3, 108, 178, 120, 220, 50],
  TER: ["Teradyne, Inc", "Technology", 224, 488, 191, 264, 341, 34900000000, 1.78, 0.593, 0.325, 0.275, 0.698, 1.89, 137000000, 467000000, 1760000000, 601000000, 18.4, 25.7, 377, 240, 500, 16],
  VRT: ["Vertiv Holdings, LLC", "Industrials", 185, 380, 159, 198, 266, 71200000000, 2.16, 0.381, 0.211, 0.16, 0.612, 0.912, 3360000000, 3710000000, 3190000000, 2960000000, 18.7, 34.6, 307, 190, 416, 30],
  WDC: ["Western Digital Corporation", "Technology", 361, 800, 171, 326, 427, 135000000000, 2.37, 0.526, 0.409, 0.692, 0.555, 0.509, 922000000, 1310000000, 6310000000, 2730000000, 9.1, 13.2, 570, 300, 900, 24],
  AAPL: ["Apple Inc", "Technology", 342, 361, 243, 346, 311, 4980000000000, 1.07, 0.488, 0.33, 0.276, 0.117, 0.141, 94500000000, 56700000000, 171000000000, 106000000000, 32.4, 38.2, 350, 250, 425, 38],
  MU: ["Micron Technology, Inc", "Technology", 771, 1260, 277, 787, 805, 872000000000, 2.46, 0.846, 0.797, 0.693, 3.66, 7.95, 4740000000, 74900000000, 156000000000, 47300000000, 3.75, 7.19, 1290, 361, 3000, 46],
  NVDA: ["NVIDIA Corporation", "Technology", 140, 243, 118, 172, 199, 3360000000000, 2.32, 0.749, 0.661, 0.625, 1.03, 1.08, 38700000000, 76700000000, 243000000000, 77300000000, 8.41, 15.7, 231, 135, 350, 58],
};

const CHIPS = new Set(["AMD", "AVGO", "MU", "NVDA", "TER"]);

export function exampleFundamentals(): Record<string, Fundamentals> {
  const asof = new Date().toISOString();
  const out: Record<string, Fundamentals> = {};
  for (const [symbol, [name, sector, ...n]] of Object.entries(ROWS)) {
    const numbers = Object.fromEntries(KEYS.map((k, i) => [k, n[i] ?? null])) as Record<(typeof KEYS)[number], number | null>;
    out[symbol] = { asof, name, sector, industry: CHIPS.has(symbol) ? "Semiconductors" : null, quoteType: "EQUITY", ...numbers };
  }
  return out;
}
