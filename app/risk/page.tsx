import { BackLink, PageHeader } from "@/components/ui";
import { ShowAmounts } from "@/components/privacy";
import { PortfolioRiskView } from "@/components/PortfolioRiskView";
import { AllocationView } from "@/components/AllocationView";
import { DataRefresh } from "@/components/DataRefresh";
import { getSnapshot } from "@/lib/snapshot";
import { getSectorMap } from "@/lib/sectors";
import { computePortfolioRisk } from "@/lib/portfolio-risk";
import { buildAllocation, type AllocTag } from "@/lib/allocation";
import { getAllocationTags } from "@/lib/approved-sheet";
import { isExampleMode } from "@/lib/example-mode";
import { appFeed } from "@/lib/refresh-status";

export const dynamic = "force-dynamic";

// Whole-portfolio view on purpose: sector concentration is judged across every
// account (all bridges), not the one the switcher has selected — a sector cap
// you only breach when the accounts are summed is still breached. The
// allocation section above it covers every account for the same reason.
export default async function RiskPage() {
  const feed = await appFeed(); // the data badge: next refresh, or Login needed / failed
  const [snap, sectors, example] = await Promise.all([getSnapshot(), getSectorMap(), isExampleMode()]);
  const risk = computePortfolioRisk(snap, sectors);

  // Basket / risk tags from the approved-stocks sheet, hand overrides on top.
  const file = example ? null : await getAllocationTags();
  const tags: Record<string, AllocTag> = { ...(file?.tickers ?? {}) };
  for (const [sym, o] of Object.entries(file?.overrides ?? {})) {
    const key = sym.toUpperCase();
    tags[key] = { ...tags[key], ...o };
  }
  const allocation = buildAllocation(snap, tags, file?.asof ?? null);
  const generated = Date.parse(snap.meta.generatedAt);
  const today = new Date(Number.isFinite(generated) ? generated : Date.now()).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });

  return (
    <main className="px-4">
      <ShowAmounts>
        <PageHeader
          title="Portfolio Risk"
          subtitle={
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>Allocation, and capital per sector against a {(risk.rules.sector.maxAllocationPct * 100).toFixed(0)}% cap</span>
              <DataRefresh status={feed} />
            </span>
          }
          right={<BackLink />}
        />
        <AllocationView data={allocation} today={today} />
        <PortfolioRiskView risk={risk} />
      </ShowAmounts>
    </main>
  );
}
