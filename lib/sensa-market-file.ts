// data/sensa-market.json: what the dashboard reads from Sensa Market for each
// ticker and for the market as a whole. Written by lib/sensa-market.ts; this file
// holds only its shape and its reader, so any loader can use it.
//
// Server-only.
import fs from "node:fs";
import path from "node:path";
import { sensaAccessToken } from "./sensa-auth";

export const SENSA_MARKET_PATH = path.join(process.cwd(), "data", "sensa-market.json");
/** A file older than this is from another market; readers drop it. */
const MAX_AGE_MS = 4 * 86_400_000;

export interface SensaGamma {
  flip: number | null; // price where dealer gamma changes sign
  callWall: number | null; // strike with the most call gamma
  putWall: number | null; // strike with the most put gamma
  maxPain: number | null;
  net: "pos" | "neg"; // sign of net dealer gamma
  netGex: number | null; // dollars of gamma per 1% move
  spot: number | null;
  asOf: string;
}
export interface SensaIvr {
  rank: number; // 0–100 against the past year
  iv: number | null; // as a fraction, e.g. 0.42
  date: string;
  at: string; // when it was fetched
}
export interface SensaFlow {
  date: string;
  trades: number;
  callPremium: number;
  putPremium: number;
  bullishPremium: number;
  bearishPremium: number;
}
export interface SensaDarkPool {
  date: string;
  prints: number;
  totalValue: number;
  buyValue: number;
  sellValue: number;
}
export interface SensaTicker {
  name?: string;
  last?: number | null;
  changePct?: number | null;
  gamma?: SensaGamma;
  ivr?: SensaIvr;
  flow?: SensaFlow;
  darkPool?: SensaDarkPool;
  nextEarnings?: string | null;
}
export interface SensaMarketFile {
  meta: { asOf: string; source: "sensa-market"; tickers: number };
  tickers: Record<string, SensaTicker>;
  market: {
    spx?: SensaGamma;
    fearGreed?: { score: number; label: string; cnn: number | null; date: string };
    tide?: { date: string; netCallPremium: number; netPutPremium: number; at: string };
  };
}

let cached: { mtime: number; file: SensaMarketFile } | null = null;

/** The file as written, whatever its age. Null when missing or unreadable. */
export function readSensaMarketFile(): SensaMarketFile | null {
  try {
    const mtime = fs.statSync(SENSA_MARKET_PATH).mtimeMs;
    if (cached && cached.mtime === mtime) return cached.file;
    const file = JSON.parse(fs.readFileSync(SENSA_MARKET_PATH, "utf8")) as SensaMarketFile;
    if (!file?.meta?.asOf || !file.tickers) return null;
    cached = { mtime, file: { ...file, market: file.market ?? {} } };
    return cached.file;
  } catch {
    return null;
  }
}

/** Sensa's market readings, or null when there are none, they are days old, or Sensa is
 *  not connected. Null means every reader shows what the bridge calculated itself (its
 *  own gamma walls, IV rank and prices), as before Sensa: a file left behind by a
 *  connection that has since been removed must not keep overriding them. */
export function getSensaMarket(example = false): SensaMarketFile | null {
  if (example) return null;
  if (!sensaAccessToken()) return null;
  const file = readSensaMarketFile();
  if (!file) return null;
  const at = Date.parse(file.meta.asOf);
  return Number.isFinite(at) && Date.now() - at <= MAX_AGE_MS ? file : null;
}
