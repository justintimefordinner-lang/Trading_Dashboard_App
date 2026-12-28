import { BackLink, PageHeader } from "@/components/ui";
import { ShowAmounts } from "@/components/privacy";
import { AccountSwitcher } from "@/components/AccountSwitcher";
import { StrategyTypeView } from "@/components/StrategyTypeView";
import { TickerBar } from "@/components/TickerBar";
import { appFeed } from "@/lib/refresh-status";
import { DataRefresh } from "@/components/DataRefresh";
import { getSnapshot } from "@/lib/snapshot";
import { getSelectedAccount } from "@/lib/account";
import { getClosedCovered } from "@/lib/covered-closed";
import { getClosedSpreads } from "@/lib/spreads-closed";
import { getClosedLeaps } from "@/lib/leaps-closed";
import { countPutsAndSpreads, isPutOrSpread } from "@/lib/puts";
import { parseClosedWindow } from "@/lib/date-range";

export const dynamic = "force-dynamic";

export default async function OptionsSpreadPage({ searchParams }: { searchParams: Promise<{ view?: string; range?: string; months?: string; until?: string; symbol?: string }> }) {
  const feed = await appFeed(); // the data badge: next refresh, or Login needed / failed
  const { view, range, months, until, symbol } = await searchParams;
  const { mode: closedMode, months: closedMonths, until: closedUntil } = parseClosedWindow(range, months, until);
  const snap = await getSnapshot();
  const { id, data } = await getSelectedAccount(snap);
  const sym = symbol?.toUpperCase();
  const closedCovered = (await getClosedCovered()).closed.filter((c) => !sym || c.symbol.toUpperCase() === sym);
  const closedSpreads = (await getClosedSpreads()).closed.filter((c) => !sym || c.symbol.toUpperCase() === sym);
  // Closed bought puts live in the LEAP file (it holds every long option); they belong here.
  const closedPuts = (await getClosedLeaps()).closed.filter((c) => c.optionType === "put" && (!sym || c.symbol.toUpperCase() === sym));
  const allOpen = data.options.filter(isPutOrSpread);
  const tickers = [...new Set(allOpen.map((o) => o.symbol.toUpperCase()))].sort();
  const open = allOpen.filter((o) => !sym || o.symbol.toUpperCase() === sym);

  return (
    <main className="px-4">
      <ShowAmounts>
        <PageHeader
          title="Puts & Spreads"
          subtitle={
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <AccountSwitcher accounts={snap.accounts} selectedId={id} />
              <span>· {countPutsAndSpreads(open)} open</span>
              <DataRefresh status={feed} />
            </span>
          }
          right={<BackLink />}
        />
        <TickerBar tickers={tickers} active={sym} base="/options/spread" />
        <StrategyTypeView
          type="spread"
          open={open}
          closedCovered={closedCovered}
          closedSpreads={closedSpreads}
          closedPuts={closedPuts}
          initialStatus={view === "closed" ? "closed" : "open"}
          statusFromUrl={view === "open" || view === "closed"}
          closedMode={closedMode}
          closedMonths={closedMonths} closedUntil={closedUntil}
        />
      </ShowAmounts>
    </main>
  );
}
