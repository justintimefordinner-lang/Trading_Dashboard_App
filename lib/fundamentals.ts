// Loader for data/fundamentals.json, which the bridge's fundamentals.py keeps
// about a day fresh. Market data, so it is read from the base data folder only.
// Server-only (reads the filesystem).
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./data-dirs";
import { exampleFundamentals } from "./example-fundamentals";
import type { Fundamentals } from "./quality";

export function getFundamentals(example = false): Record<string, Fundamentals> {
  if (example) return exampleFundamentals();
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "fundamentals.json"), "utf8")) as { tickers?: Record<string, Fundamentals> };
    return raw?.tickers && typeof raw.tickers === "object" ? raw.tickers : {};
  } catch {
    return {};
  }
}
