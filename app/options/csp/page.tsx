import { BackLink, PageHeader } from "@/components/ui";
import { ShowAmounts } from "@/components/privacy";
import { AccountSwitcher } from "@/components/AccountSwitcher";
import { OptionsTypeView, type CspFilter } from "@/components/OptionsTypeView";
import { TickerBar } from "@/components/TickerBar";
import { appFeed } from "@/lib/refresh-status";
import { DataRefresh } from "@/components/DataRefresh";
import { getSnapshot } from "@/lib/snapshot";
import { getSelectedAccount } from "@/lib/account";
import { getEarnings } from "@/lib/earnings";
import { getClosedCsps } from "@/lib/csp-closed";
import { getClosedLeaps } from "@/lib/leaps-closed";
import { parseClosedWindow } from "@/lib/date-range";
import type { OptionPosition } from "@/lib/types";

export const dynamic = "force-dynamic";

const isCsp = (o: OptionPosition) => o.kind === "csp";

function toCspFilter(v: string | undefined): CspFilter | undefined {
  return v === "atrisk" || v === "rollable" || v === "hold" ? v : undefined;
}

export default async function OptionsCspPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; view?: string; range?: string; months?: string; until?: string; symbol?: string }>;
}) {
  const feed = await appFeed(); // the data badge: next refresh, or Login needed / failed
  const { filter, view, range, months, until, symbol } = await searchParams;
  const { mode: closedMode, months: closedMonths, until: closedUntil } = parseClosedWindow(range, months, until);
  const snap = await getSnapshot();
  const { id, data } = await getSelectedAccount(snap);
  const earnings = getEarnings(snap.meta.source === "example");
  const sym = symbol?.toUpperCase();
  const allCsps = data.options.filter(isCsp);
  const tickers = [...new Set(allCsps.map((o) => o.symbol.toUpperCase()))].sort();
  const open = allCsps
    .filter((o) => !sym || o.symbol.toUpperCase() === sym)
    .map((o) => ({ ...o, erDate: earnings[o.symbol.toUpperCase()] ?? o.erDate ?? null }));
  const closedCsps = (await getClosedCsps()).closed.filter((c) => !sym || c.symbol.toUpperCase() === sym);
  const closedLeaps = (await getClosedLeaps()).closed.filter((c) => !sym || c.symbol.toUpperCase() === sym);

  return (
    <main className="px-4">
      <ShowAmounts>
        <PageHeader
          title="Cash-Secured Puts"
          subtitle={
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <AccountSwitcher accounts={snap.accounts} selectedId={id} />
              <span>· {open.length} open</span>
              <DataRefresh status={feed} />
            </span>
          }
          right={<BackLink />}
        />
        <TickerBar tickers={tickers} active={sym} base="/options/csp" />
        <OptionsTypeView
          type="csp"
          open={open}
          closedCsps={closedCsps}
          closedLeaps={closedLeaps}
          initialCspFilter={toCspFilter(filter)}
          initialStatus={view === "closed" ? "closed" : "open"}
          statusFromUrl={view === "open" || view === "closed"}
          closedMode={closedMode}
          closedMonths={closedMonths} closedUntil={closedUntil}
        />
      </ShowAmounts>
    </main>
  );
}
