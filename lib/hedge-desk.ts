// Server-side inputs for the Hedge Desk page that the snapshot does not carry:
// where QQQ and SMH trade, their put chains, and the VIX futures curve.
//
// The bridge writes data/hedge-desk.json alongside its hourly scan (hedge_desk.py).
// A bridge that predates it leaves the page to work from prices alone: QQQ and SMH
// from Yahoo, strikes and skip lines in dollars, no priced contracts, and the VIX
// curve read off VIX against 3-month VIX.
import fs from "node:fs";
import path from "node:path";
import type { DeskChain } from "./hedge-playbook";
import { getQuantScan } from "./quant";
import { lastClose } from "./example-market";

export const HEDGE_DESK_PATH = path.join(process.cwd(), "data", "hedge-desk.json");

interface VxQuote {
  sym: string;
  price: number;
  exp?: string;
}
interface HedgeDeskFile {
  meta?: { asOf?: string; source?: string };
  chains?: Record<string, DeskChain | null> | null;
  vx?: { front?: VxQuote | null; next?: VxQuote | null } | null;
  vol?: { vixChgPct?: number | null; vxnChgPct?: number | null } | null;
}

export interface HedgeDesk {
  asOf: string | null; // when the bridge wrote the chains
  spots: { QQQ: number | null; SMH: number | null };
  spotSource: "bridge" | "yahoo" | "example" | null;
  chains: { QQQ: DeskChain | null; SMH: DeskChain | null };
  vxFront: number | null; // this month's VIX future
  vxNext: number | null;
  volJump: number | null; // the larger of VIX's and VXN's rise today, in percent
}

// QQQ's close on the example dataset's date (lib/example-market.ts, 2026-09-18).
// It lives here, not in that generated file, so a regeneration cannot drop it.
const EXAMPLE_QQQ = 721.45;

/** Chains older than this are prices from another market; the page drops them. */
const MAX_AGE_MS = 4 * 86_400_000;

function readFile(): HedgeDeskFile | null {
  try {
    return JSON.parse(fs.readFileSync(HEDGE_DESK_PATH, "utf8")) as HedgeDeskFile;
  } catch {
    return null;
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

function usableChain(c: DeskChain | null | undefined): DeskChain | null {
  if (!c || !num(c.price) || !Array.isArray(c.puts)) return null;
  const puts = c.puts.filter((p) => p && typeof p.exp === "string" && num(p.strike) != null && typeof p.bid === "number" && num(p.ask) != null);
  return puts.length ? { sym: c.sym, price: c.price, puts } : null;
}

// Yahoo's chart endpoint carries the last regular-session price in its meta block.
const spotCache = new Map<string, { at: number; price: number }>();
async function yahooSpot(symbol: string): Promise<number | null> {
  const hit = spotCache.get(symbol);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.price;
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`, {
      headers: { "User-Agent": "Mozilla/5.0 (portfolio-dashboard hedge)", Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return hit?.price ?? null;
    const json = (await res.json()) as { chart?: { result?: { meta?: { regularMarketPrice?: number } }[] } };
    const price = num(json.chart?.result?.[0]?.meta?.regularMarketPrice);
    if (price != null) spotCache.set(symbol, { at: Date.now(), price });
    return price ?? hit?.price ?? null;
  } catch {
    return hit?.price ?? null;
  }
}

export async function getHedgeDesk(example = false): Promise<HedgeDesk> {
  if (example) {
    return {
      asOf: null,
      spots: { QQQ: EXAMPLE_QQQ, SMH: num(lastClose("SMH")) },
      spotSource: "example",
      chains: { QQQ: null, SMH: null },
      vxFront: null,
      vxNext: null,
      volJump: null,
    };
  }
  const file = readFile();
  const asOf = file?.meta?.asOf ?? null;
  const t = asOf ? Date.parse(asOf) : NaN;
  const fresh = Number.isFinite(t) && Date.now() - t <= MAX_AGE_MS;
  const chains = {
    QQQ: fresh ? usableChain(file?.chains?.QQQ) : null,
    SMH: fresh ? usableChain(file?.chains?.SMH) : null,
  };
  const spots: HedgeDesk["spots"] = { QQQ: chains.QQQ?.price ?? null, SMH: chains.SMH?.price ?? null };
  let spotSource: HedgeDesk["spotSource"] = spots.QQQ != null || spots.SMH != null ? "bridge" : null;
  // The hourly scan already carries one hedge chain (SMH unless HEDGE_SYM says otherwise).
  const scanHedge = getQuantScan(false)?.hedge;
  if (scanHedge && (scanHedge.sym === "QQQ" || scanHedge.sym === "SMH") && spots[scanHedge.sym] == null) {
    spots[scanHedge.sym] = num(scanHedge.price);
    if (spots[scanHedge.sym] != null && spotSource == null) spotSource = "bridge";
  }
  if (spots.QQQ == null || spots.SMH == null) {
    const [q, s] = await Promise.all([spots.QQQ == null ? yahooSpot("QQQ") : null, spots.SMH == null ? yahooSpot("SMH") : null]);
    if (spots.QQQ == null) spots.QQQ = q;
    if (spots.SMH == null) spots.SMH = s;
    if (spotSource == null && (q != null || s != null)) spotSource = "yahoo";
  }
  const vixUp = file?.vol?.vixChgPct;
  const vxnUp = file?.vol?.vxnChgPct;
  const jumps = [vixUp, vxnUp].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return {
    asOf: fresh ? asOf : null,
    spots,
    spotSource,
    chains,
    vxFront: fresh ? num(file?.vx?.front?.price) : null,
    vxNext: fresh ? num(file?.vx?.next?.price) : null,
    volJump: fresh && jumps.length ? Math.max(...jumps) : null,
  };
}
