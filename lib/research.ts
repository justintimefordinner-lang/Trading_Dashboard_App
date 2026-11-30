// Server-side loader for the research feed (data/research.json, written by the
// Python research_sync). Import only from server components. Returns null when the
// file is absent so the page can show a "run the sync" hint instead of crashing.
//
// The bridge rebuilds the feed every fifteen minutes from Schwab quotes. When it
// has stopped (the Schwab sign-in lapsed) and Sensa Market has read the market
// since, each ticker's price here is Sensa's, and its place in the Bollinger band
// is re-read from that price. RSI, MACD and the setup scores stay as the bridge
// last worked them out; `priceFrom` tells the page so it can say so.
import fs from "node:fs";
import path from "node:path";
import { hasData, type ResearchFile } from "./research-types";
import { exampleResearch } from "./example-research";
import { getSensaMarket } from "./sensa-market-file";

export const RESEARCH_PATH = path.join(process.cwd(), "data", "research.json");
/** The bridge writes every fifteen minutes; behind Sensa by this much, it has stopped. */
const BRIDGE_BEHIND_MS = 90 * 60_000;

function withSensaPrices(file: ResearchFile): ResearchFile {
  const market = getSensaMarket();
  if (!market) return file;
  const bridgeAt = Date.parse(file.meta.asOf);
  const sensaAt = Date.parse(market.meta.asOf);
  if (!Number.isFinite(bridgeAt) || !Number.isFinite(sensaAt) || sensaAt - bridgeAt < BRIDGE_BEHIND_MS) return file;
  const tickers: ResearchFile["tickers"] = {};
  let changed = 0;
  for (const [sym, t] of Object.entries(file.tickers)) {
    const last = market.tickers[sym]?.last;
    if (!hasData(t) || typeof last !== "number" || !(last > 0)) {
      tickers[sym] = t;
      continue;
    }
    const width = t.bbUpper - t.bbLower;
    tickers[sym] = { ...t, price: last, pctB: width > 0 ? (last - t.bbLower) / width : t.pctB };
    changed++;
  }
  if (changed === 0) return file;
  return { ...file, tickers, meta: { ...file.meta, priceFrom: "sensa", priceAsOf: market.meta.asOf } };
}

export function getResearch(example = false): ResearchFile | null {
  if (example) return exampleResearch;
  try {
    const raw = fs.readFileSync(RESEARCH_PATH, "utf8");
    const parsed = JSON.parse(raw) as ResearchFile;
    if (parsed?.tickers) return withSensaPrices(parsed);
  } catch {
    // missing or malformed — caller falls back to the plain approved list
  }
  return null;
}
