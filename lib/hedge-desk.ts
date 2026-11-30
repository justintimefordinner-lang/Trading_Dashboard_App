// Server-side inputs for the Hedge Desk page that the snapshot does not carry:
// where QQQ and SMH trade, their put chains, and the VIX futures curve.
//
// Two optional files feed it, in the same shape:
//   data/hedge-desk.json        the Schwab bridge, alongside its hourly scan (hedge_desk.py)
//   data/hedge-desk-sensa.json  this dashboard, from Sensa Market, once connected in Settings (lib/sensa-desk.ts)
// The bridge's file wins wherever it has something; Sensa's fills the gaps. Its
// VIX "futures" are worked out from VIX options by put-call parity, since Sensa
// has no futures feed.
//
// With neither file the page works from prices alone: QQQ and SMH from Yahoo,
// strikes and skip lines in dollars, no priced contracts, and the VIX curve read
// off VIX against 3-month VIX.
import fs from "node:fs";
import path from "node:path";
import type { DeskChain } from "./hedge-playbook";
import { getQuantScan } from "./quant";
import { lastClose } from "./example-market";
import { EXAMPLE_VX, exampleChains } from "./example-hedge";
import { marketOpen } from "./market-clock";

const DATA_DIR = path.join(process.cwd(), "data");
export const HEDGE_DESK_PATH = path.join(DATA_DIR, "hedge-desk.json");
export const HEDGE_DESK_SENSA_PATH = path.join(DATA_DIR, "hedge-desk-sensa.json");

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

export type DeskSource = "bridge" | "sensa";
/** Who wrote the chains on screen: a real source, or the worked-out example chains. */
export type ChainSource = DeskSource | "example";

export interface HedgeDesk {
  asOf: string | null; // when the chains were written
  chainSource: ChainSource | null; // who wrote them
  spots: { QQQ: number | null; SMH: number | null };
  spotSource: DeskSource | "yahoo" | "example" | null;
  chains: { QQQ: DeskChain | null; SMH: DeskChain | null };
  vxFront: number | null; // this month's VIX future
  vxNext: number | null;
  curveFrom: "futures" | "options" | null; // quoted futures, or implied from VIX options
  curveExample?: boolean; // the futures pair is the example one
  volJump: number | null; // the larger of VIX's and VXN's rise today, in percent
}

// QQQ's close on the example dataset's date (lib/example-market.ts, 2026-11-27).
// It lives here, not in that generated file, so a regeneration cannot drop it.
const EXAMPLE_QQQ = 650.99;

/** A file older than this holds prices from another market; the page drops it. */
const MAX_AGE_MS = 4 * 86_400_000;
/** With the market open, a bridge file this far behind Sensa's is no longer being written. */
const BRIDGE_BEHIND_MS = 2 * 3_600_000;

/** One source's file, or null when it is missing, unreadable or stale. */
function load(file: string): { data: HedgeDeskFile; asOf: string } | null {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as HedgeDeskFile;
    const asOf = data?.meta?.asOf;
    if (!asOf) return null;
    const t = Date.parse(asOf);
    return Number.isFinite(t) && Date.now() - t <= MAX_AGE_MS ? { data, asOf } : null;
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
    // Worked-out chains and a futures pair (lib/example-hedge.ts), so the example
    // desk prices its hedges and reads its curve the way a connected one does.
    const spots = { QQQ: EXAMPLE_QQQ, SMH: num(lastClose("SMH")) };
    return {
      asOf: new Date().toISOString(),
      chainSource: "example",
      spots,
      spotSource: "example",
      chains: exampleChains(spots),
      vxFront: EXAMPLE_VX.front,
      vxNext: EXAMPLE_VX.next,
      curveFrom: "futures",
      curveExample: true,
      volJump: 0.6,
    };
  }
  const bridge = load(HEDGE_DESK_PATH);
  const sensa = load(HEDGE_DESK_SENSA_PATH);

  // Chains: both funds from one source, so the two are priced at the same moment.
  const fromBridge = { QQQ: usableChain(bridge?.data.chains?.QQQ), SMH: usableChain(bridge?.data.chains?.SMH) };
  const fromSensa = { QQQ: usableChain(sensa?.data.chains?.QQQ), SMH: usableChain(sensa?.data.chains?.SMH) };
  const count = (c: { QQQ: DeskChain | null; SMH: DeskChain | null }) => (c.QQQ ? 1 : 0) + (c.SMH ? 1 : 0);
  // The bridge rewrites its file every hour of the session. Hours behind Sensa's
  // with the market open, it has stopped (its Schwab sign-in lapsed) and Sensa's
  // file is the live one.
  const bridgeBehind = bridge != null && sensa != null && marketOpen() && Date.parse(sensa.asOf) - Date.parse(bridge.asOf) > BRIDGE_BEHIND_MS;
  let chainSource: DeskSource | null = null;
  if (!bridgeBehind && count(fromBridge) > 0 && count(fromBridge) >= count(fromSensa)) chainSource = "bridge";
  else if (count(fromSensa) > 0) chainSource = "sensa";
  else if (count(fromBridge) > 0) chainSource = "bridge";
  const chains = chainSource === "bridge" ? fromBridge : chainSource === "sensa" ? fromSensa : { QQQ: null, SMH: null };
  const asOf = chainSource === "bridge" ? (bridge?.asOf ?? null) : chainSource === "sensa" ? (sensa?.asOf ?? null) : null;

  const spots: HedgeDesk["spots"] = { QQQ: chains.QQQ?.price ?? null, SMH: chains.SMH?.price ?? null };
  let spotSource: HedgeDesk["spotSource"] = spots.QQQ != null || spots.SMH != null ? chainSource : null;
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

  // The curve: quoted futures from the bridge first, else the pair implied from VIX options.
  const pair = (f: HedgeDeskFile | undefined): [number, number] | null => {
    const front = num(f?.vx?.front?.price);
    const next = num(f?.vx?.next?.price);
    return front != null && next != null ? [front, next] : null;
  };
  const fresh = bridgeBehind ? pair(sensa?.data) : null;
  const quoted = fresh ? null : pair(bridge?.data);
  const implied = fresh ?? (quoted ? null : pair(sensa?.data));
  const curve = quoted ?? implied;

  const jumps = [bridge?.data.vol?.vixChgPct, bridge?.data.vol?.vxnChgPct, sensa?.data.vol?.vixChgPct, sensa?.data.vol?.vxnChgPct].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  return {
    asOf,
    chainSource,
    spots,
    spotSource,
    chains,
    vxFront: curve ? curve[0] : null,
    vxNext: curve ? curve[1] : null,
    curveFrom: quoted ? "futures" : implied ? "options" : null,
    volJump: jumps.length ? Math.max(...jumps) : null,
  };
}
