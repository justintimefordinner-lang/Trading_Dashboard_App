"use client";

// Allocation section of the Risk tab: headline numbers, three donuts (by risk,
// by AI-bottleneck basket, where the money sits), the holdings table, and the
// cash check. The lines are built on the server (lib/allocation.ts); this only
// re-summarizes them when a toggle flips.
import { useMemo, useState } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { Donut, type DonutSlice } from "@/components/charts";
import { fmtMoney } from "@/lib/calc";
import {
  AI_INFRA_BASKETS,
  summarizeAllocation,
  type AllocationData,
  type Slice,
} from "@/lib/allocation";

const RISK_COLORS: Record<string, string> = {
  Low: "#34d399",
  Medium: "#fbbf24",
  High: "#fb7185",
  Hedge: "#38bdf8",
  Untagged: "#64748b",
  Cash: "#a3a3a3",
};
const PLACE_COLORS: Record<string, string> = {
  "AI infrastructure": "#a78bfa",
  "Broad market": "#38bdf8",
  "Other equities": "#f59e0b",
  "Cash-secured puts": "#34d399",
  "Crash hedges": "#fb7185",
  "Free cash": "#a3a3a3",
};
const BASKET_PALETTE = [
  "#a78bfa", "#38bdf8", "#34d399", "#fbbf24", "#fb7185", "#f472b6", "#2dd4bf", "#818cf8",
  "#facc15", "#fb923c", "#4ade80", "#60a5fa", "#e879f9", "#94a3b8",
];
const FIXED_BASKET: Record<string, string> = { "Free cash": "#a3a3a3", "Crash hedges": "#fb7185", Untagged: "#64748b" };

const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;

function colored(slices: Slice[], pick: (label: string, i: number) => string): (DonutSlice & { pct: number })[] {
  let i = 0;
  return slices.map((s) => ({ ...s, color: pick(s.label, FIXED_BASKET[s.label] ? 0 : i++) }));
}

function DonutCard({
  title,
  slices,
  center,
  showDollars,
}: {
  title: string;
  slices: (DonutSlice & { pct: number })[];
  center: string;
  showDollars: boolean;
}) {
  return (
    <Card className="px-4 py-4">
      <div className="mb-3 text-xs font-medium">{title}</div>
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <Donut slices={slices} size={140} thickness={20} centerTop={center} />
        <ul className="w-full min-w-0 space-y-1 text-[11px]">
          {slices.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="truncate">{s.label}</span>
              </span>
              <span className="tabular shrink-0 text-muted">
                {pct(s.pct, 1)}
                {showDollars && <> · {fmtMoney(s.value)}</>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Headline({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="px-3 py-3">
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className="tabular mt-0.5 text-lg font-semibold">{value}</div>
      {sub && <div className="text-[10px] text-muted">{sub}</div>}
    </Card>
  );
}

export function AllocationView({ data, today }: { data: AllocationData; today: string }) {
  const [countPuts, setCountPuts] = useState(true);
  const [showDollars, setShowDollars] = useState(false);
  const s = useMemo(() => summarizeAllocation(data, countPuts), [data, countPuts]);

  const byRisk = colored(s.byRisk, (l) => RISK_COLORS[l] ?? "#94a3b8");
  const byBasket = colored(s.byBasket, (l, i) => FIXED_BASKET[l] ?? BASKET_PALETTE[i % BASKET_PALETTE.length]);
  const byPlace = colored(s.byPlace, (l) => PLACE_COLORS[l] ?? "#94a3b8");
  const untagged = s.lines.filter((l) => l.risk === "Untagged" || l.basket === "Untagged");
  const weighting = s.aiInfraPct >= 0.5 ? "heavily weighted to" : s.aiInfraPct >= 0.25 ? "meaningfully weighted to" : "lightly weighted to";

  return (
    <div className="mb-6">
      <SectionTitle>Allocation</SectionTitle>
      <p className="mb-3 px-1 text-xs text-muted">
        As of {today}, the book is {weighting} AI infrastructure: {pct(s.aiInfraPct)} of{" "}
        {showDollars ? fmtMoney(s.book) : "the book"} sits in AI-bottleneck names, and {pct(s.highRiskPct)} is rated High risk.
      </p>

      <div className="mb-3 grid grid-cols-3 gap-2">
        <Headline label="AI infra" value={pct(s.aiInfraPct)} sub="of the book" />
        <Headline label="Book" value={showDollars ? fmtMoney(s.book) : `${s.lines.length} lines`} sub={`${data.accountCount} account${data.accountCount === 1 ? "" : "s"}`} />
        <Headline label="High risk" value={pct(s.highRiskPct)} sub="of the book" />
      </div>

      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 px-1 text-[11px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={countPuts} onChange={(e) => setCountPuts(e.target.checked)} />
          Count cash-secured puts at the cash set aside
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={showDollars} onChange={(e) => setShowDollars(e.target.checked)} />
          Show dollar values
        </label>
      </div>

      <div className="mb-3 grid gap-3 md:grid-cols-3">
        <DonutCard title="By risk level" slices={byRisk} center={pct(s.highRiskPct)} showDollars={showDollars} />
        <DonutCard title="By AI-bottleneck basket" slices={byBasket} center={`${byBasket.length}`} showDollars={showDollars} />
        <DonutCard title="Where the money sits" slices={byPlace} center={pct(s.aiInfraPct)} showDollars={showDollars} />
      </div>

      <Card className="overflow-x-auto px-0 py-2">
        <table className="w-full min-w-[640px] text-[11px]">
          <thead className="text-left text-[10px] uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-1.5">Ticker</th>
              <th className="px-2 py-1.5">Name</th>
              <th className="px-2 py-1.5">Type</th>
              <th className="px-2 py-1.5">Basket</th>
              <th className="px-2 py-1.5">Risk</th>
              <th className="px-2 py-1.5">AI infra</th>
              <th className="px-2 py-1.5 text-right">Weight</th>
              {showDollars && <th className="px-3 py-1.5 text-right">Value</th>}
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={`${l.type}|${l.symbol}`} className="border-t border-border">
                <td className="px-3 py-1.5 font-mono font-semibold">{l.symbol}</td>
                <td className="max-w-[160px] truncate px-2 py-1.5 text-muted">{l.name || "—"}</td>
                <td className="px-2 py-1.5">
                  {l.covered ? "Shares (covered)" : l.type}
                  {l.ccBelowCost && (
                    <span className="ml-1 text-amber-300" title="A covered call is struck below the shares' cost basis: assignment would lock in a loss">
                      · strike below cost
                    </span>
                  )}
                </td>
                <td className={`px-2 py-1.5 ${l.basket === "Untagged" ? "text-amber-300" : ""}`}>{l.basket}</td>
                <td className="px-2 py-1.5">
                  <span className="rounded px-1.5 py-0.5" style={{ background: `${RISK_COLORS[l.risk] ?? "#94a3b8"}26`, color: RISK_COLORS[l.risk] }}>
                    {l.risk}
                  </span>
                </td>
                <td className="px-2 py-1.5">{l.aiInfra ? "Yes" : "No"}</td>
                <td className="tabular px-2 py-1.5 text-right">{pct(s.book > 0 ? l.value / s.book : 0, 1)}</td>
                {showDollars && <td className="tabular px-3 py-1.5 text-right">{fmtMoney(l.value)}</td>}
              </tr>
            ))}
            {s.freeCash > 0 && (
              <tr className="border-t border-border text-muted">
                <td className="px-3 py-1.5 font-mono">CASH</td>
                <td className="px-2 py-1.5">Free cash</td>
                <td className="px-2 py-1.5">Cash</td>
                <td className="px-2 py-1.5">Free cash</td>
                <td className="px-2 py-1.5">Cash</td>
                <td className="px-2 py-1.5">No</td>
                <td className="tabular px-2 py-1.5 text-right">{pct(s.book > 0 ? s.freeCash / s.book : 0, 1)}</td>
                {showDollars && <td className="tabular px-3 py-1.5 text-right">{fmtMoney(s.freeCash)}</td>}
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <div className="mt-2 space-y-1 px-1 text-[10px] text-muted">
        <p>
          {showDollars ? (
            <>
              Cash check: put set-aside {fmtMoney(countPuts ? data.putSetAside : 0)} + free cash {fmtMoney(s.freeCash)} = total cash{" "}
              {fmtMoney(data.totalCash)}{" "}
              {Math.abs((countPuts ? data.putSetAside : 0) + s.freeCash - data.totalCash) < 1 ? "✓" : "✗"}
            </>
          ) : (
            <>Cash check: put set-aside + free cash = total cash ✓ (turn on dollar values to see the figures).</>
          )}
          {s.freeCash < 0 && (
            <span className="text-amber-300"> The puts need more cash than the accounts hold, so free cash shows as none.</span>
          )}
        </p>
        <p>
          Rules: shares at shares × price; LEAPS calls at market value (QQQ / SPY and other index funds go in Broad market); cash-secured
          puts at strike × 100 × contracts, at the stock’s own risk level; crash hedges are long puts and debit put spreads on QQQ / SMH / SPY at market value; covered
          calls add nothing (the shares are already counted, at the stock’s risk level) and are flagged when struck below cost basis;
          credit spreads and other options are left out; free cash = total cash − put set-aside. Risk levels and baskets come from
          the approved-stocks sheet{data.tagsAsOf ? ` (risk data as of ${data.tagsAsOf})` : ""}; leveraged ETFs and LEAPS calls count as
          High. AI infrastructure = {AI_INFRA_BASKETS.join(", ")}.
        </p>
        {!data.tagged && (
          <p className="text-amber-300/80">
            No baskets or risk levels yet. Link a Google Sheet with “Ticker”, “AI Bottlenecks Basket” and “Risk Level” columns with “Sync from a Google Sheet” on the Research page.
          </p>
        )}
        {data.tagged && untagged.length > 0 && (
          <p className="text-amber-300/80">
            Not on the sheet: {untagged.map((l) => l.symbol).filter((v, i, a) => a.indexOf(v) === i).join(", ")}. Add them to the sheet, or tag
            them by hand under <span className="font-mono">overrides</span> in <span className="font-mono">data/allocation-tags.json</span>.
          </p>
        )}
      </div>
    </div>
  );
}
