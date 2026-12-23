import { BackLink, Card, PageHeader } from "@/components/ui";
import { AccountSwitcher } from "@/components/AccountSwitcher";
import { TaxesView, type Booked } from "@/components/TaxesView";
import { getSelectedAccount } from "@/lib/account";
import { getApproved } from "@/lib/approved";
import { readClosedFor } from "@/lib/closed-files";
import { getClosedCovered } from "@/lib/covered-closed";
import { getClosedCsps } from "@/lib/csp-closed";
import { getEarnings } from "@/lib/earnings";
import { isExampleMode } from "@/lib/example-mode";
import { getFundamentals } from "@/lib/fundamentals";
import { getClosedLeaps } from "@/lib/leaps-closed";
import { computePortfolioRisk } from "@/lib/portfolio-risk";
import { getSectorMap } from "@/lib/sectors";
import { getSnapshot } from "@/lib/snapshot";
import { getClosedSpreads } from "@/lib/spreads-closed";
import { getClosedStocks } from "@/lib/stocks-closed";
import { openLosses, redeployList, tradingDaysLeft, WASH_DAYS, addDays, type ClosedTrade } from "@/lib/tax-plan";
import { readPaper } from "@/lib/trader";

export const dynamic = "force-dynamic";

interface ClosedLike {
  accountId?: string;
  name?: string;
  symbol: string;
  realizedPnl: number;
  openedAt: string;
  closedAt: string;
}
const EMPTY = { meta: { generatedAt: "", source: "" }, closed: [] };
const trade = (c: ClosedLike): ClosedTrade => ({ symbol: c.symbol, pnl: c.realizedPnl, openedAt: c.openedAt ?? "", closedAt: c.closedAt ?? "" });

// Year-end planning: losses still open that could be booked by Dec 31, and
// approved names well off their highs to look at with the money. Reads only;
// nothing on this page places or suggests an order.
export default async function TaxesPage() {
  const example = await isExampleMode();
  const snap = await getSnapshot();
  const { id, data } = await getSelectedAccount(snap);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const year = today.slice(0, 4);

  // The trader's practice account holds no real money, so it has no taxes and cannot cause a wash sale.
  const paperId = example ? null : (readPaper()?.meta.accountId ?? null);
  const real = snap.accounts.filter((a) => a.id !== paperId);
  const all = real.map((a) => snap.data[a.id]).filter(Boolean);

  const [stocks, csps, covered, spreads, leaps] = await Promise.all([getClosedStocks(), getClosedCsps(), getClosedCovered(), getClosedSpreads(), getClosedLeaps()]);
  const own: { rows: ClosedLike[]; long: boolean }[] = [
    { rows: stocks.closed, long: true },
    { rows: leaps.closed, long: true },
    { rows: csps.closed, long: false },
    { rows: covered.closed, long: false },
    { rows: spreads.closed, long: false },
  ];
  const booked: Booked = { short: 0, long: 0, trades: 0 };
  for (const { rows, long } of own) {
    for (const c of rows) {
      if (!c.closedAt?.startsWith(year)) continue;
      const isLong = long && !!c.openedAt && Date.parse(c.closedAt) - Date.parse(c.openedAt) > 365 * 86_400_000;
      booked[isLong ? "long" : "short"] += c.realizedPnl;
      booked.trades++;
    }
  }

  // Wash sales reach across every account, so the recent-trade check does too.
  const since = addDays(today, -WASH_DAYS);
  const everywhere = example
    ? own.flatMap((o) => o.rows)
    : ["stocks-closed.json", "leaps-closed.json", "csp-closed.json", "covered-closed.json", "spreads-closed.json"].flatMap(
        (f) => readClosedFor<ClosedLike>(f, EMPTY, new Set(real.map((a) => a.id))).closed,
      );
  const recent = everywhere.map(trade).filter((t) => t.closedAt.slice(0, 10) >= since);

  const held = new Set<string>();
  for (const d of all) {
    for (const e of d.equities) held.add(e.symbol.toUpperCase());
    for (const o of d.options) held.add(o.symbol.toUpperCase());
  }

  const fundamentals = getFundamentals(example);
  const losses = id === paperId ? { rows: [], indexSkipped: false } : openLosses(data, all, recent, today);
  const redeploy = redeployList(getApproved(), fundamentals, held, recent, getEarnings(example), today);
  const sectorMap = await getSectorMap();
  const risk = computePortfolioRisk({ ...snap, accounts: real }, sectorMap);
  const lossSectors: Record<string, string> = {};
  for (const r of losses.rows) {
    const s = fundamentals[r.symbol]?.sector ?? sectorMap[r.symbol];
    if (s) lossSectors[r.symbol] = s;
  }
  const days = tradingDaysLeft(today);

  return (
    <main className="px-4">
      <PageHeader
        title="Taxes"
        subtitle={
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <AccountSwitcher accounts={snap.accounts} selectedId={id} />
            <span>
              · {year} planning · {days === 0 ? "last trading day has passed" : `${days} trading day${days === 1 ? "" : "s"} left`}
            </span>
          </span>
        }
        right={<BackLink href="/research" />}
      />
      {id === paperId ? (
        <Card className="mt-4 px-4 py-4 text-[12px] leading-relaxed text-muted">
          This is the practice account, so it has no taxes. Pick a real account above to see its losses.
        </Card>
      ) : null}
      <TaxesView
        year={year}
        paper={id === paperId}
        booked={booked}
        losses={losses.rows}
        indexSkipped={losses.indexSkipped}
        lossSectors={lossSectors}
        redeploy={redeploy}
        sectorPct={Object.fromEntries(risk.sectors.map((s) => [s.sector, s.pct]))}
        sectorCap={risk.rules.sector.maxAllocationPct}
      />
    </main>
  );
}
