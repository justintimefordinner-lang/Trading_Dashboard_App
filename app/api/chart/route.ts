// On-demand daily chart for one ticker: two years of OHLC from Sensa Market when
// it is connected, else from Yahoo Finance's public chart endpoint (the bridge
// has no on-request path, and the app itself has no Schwab access), with every
// indicator computed here. Dealer-gamma walls come from Sensa for any ticker
// when it is connected; without it, from the bridge's snapshot for a ticker you
// hold. Example mode returns the synthetic fixture so a public demo never
// reaches out.
//
// GET /api/chart?symbol=GLW → ChartData (lib/chart-indicators.ts) or { error }.
import { isExampleMode } from "@/lib/example-mode";
import { exampleChartData } from "@/lib/example";
import { getSnapshot } from "@/lib/snapshot";
import { buildChartData, type ChartData } from "@/lib/chart-indicators";
import { fetchBars, openSensaQuick, type PriceBars } from "@/lib/price-bars";
import { getSensaMarket } from "@/lib/sensa-market-file";
import { readGamma } from "@/lib/sensa-market";

export const dynamic = "force-dynamic";

const TICKER_RE = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const CACHE_TTL_MS = 10 * 60 * 1000; // a daily chart doesn't change inside ten minutes
const cache = new Map<string, { at: number; data: ChartData }>();

type Walls = { callWall: number | null; putWall: number | null; gammaFlip: number | null };

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("symbol") ?? "";
  const symbol = raw.trim().toUpperCase();
  if (!TICKER_RE.test(symbol)) {
    return Response.json({ error: "Enter a ticker like GLW or BRK.B." }, { status: 400 });
  }

  if (await isExampleMode()) return Response.json(exampleChartData(symbol));

  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return Response.json(hit.data);

  const mcp = await openSensaQuick();
  let fetched: PriceBars;
  try {
    fetched = await fetchBars(symbol, mcp);
  } catch (e) {
    const msg = e instanceof Error && e.name === "TimeoutError" ? "Yahoo Finance timed out." : "Couldn't reach Yahoo Finance.";
    return Response.json({ error: msg }, { status: 502 });
  }
  if ("error" in fetched) return Response.json({ error: fetched.error }, { status: 404 });

  // Gamma walls. Sensa's hourly file covers the approved list and everything
  // held; any other ticker is asked for now. Without Sensa, the bridge writes its
  // own estimate onto held equities (≥100 shares) in the snapshot.
  let walls: Walls = { callWall: null, putWall: null, gammaFlip: null };
  const filed = getSensaMarket()?.tickers[symbol]?.gamma;
  if (filed) walls = { callWall: filed.callWall, putWall: filed.putWall, gammaFlip: filed.flip };
  else if (mcp) {
    try {
      const answer = await Promise.race([
        mcp.call("get_greeks_analytics", { symbol }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
      ]);
      const g = answer ? readGamma(answer.data) : null;
      if (g) walls = { callWall: g.callWall, putWall: g.putWall, gammaFlip: g.flip };
    } catch {
      // no option chain for this ticker — chart without walls
    }
  }
  if (walls.callWall == null && walls.putWall == null && walls.gammaFlip == null) {
    try {
      const snap = await getSnapshot();
      for (const acct of Object.values(snap.data)) {
        const eq = acct.equities.find((e) => e.symbol.toUpperCase() === symbol && e.gamma);
        if (eq?.gamma) {
          walls = { callWall: eq.gamma.callWall, putWall: eq.gamma.putWall, gammaFlip: eq.gamma.flip };
          break;
        }
      }
    } catch {
      // no snapshot — chart without walls
    }
  }

  const data = buildChartData(symbol, fetched.bars, {
    companyName: fetched.companyName,
    spotPrice: fetched.spotPrice,
    ...walls,
    asOf: new Date().toISOString(),
  });
  cache.set(symbol, { at: Date.now(), data });
  return Response.json(data);
}
