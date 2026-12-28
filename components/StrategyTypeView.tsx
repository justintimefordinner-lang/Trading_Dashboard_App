"use client";

// Single-type view for covered calls, or for bought puts and vertical spreads together. Pinned Open|Closed
// toggle (default Open). Covered calls reuse OpenGroupCard; spreads combine their
// two legs into one complete vertical (SpreadGroupCard) with net stats. Closed
// round-trips render via ClosedStrategy. Mirrors the CSP/LEAP experience.
import { useState } from "react";
import { usePersistentState } from "@/lib/view-state";
import Link from "next/link";
import { Card, Stat } from "@/components/ui";
import { Amt } from "@/components/privacy";
import { OpenGroupCard } from "@/components/OpenGroupCard";
import { SpreadGroupCard } from "@/components/SpreadGroupCard";
import { ClosedStrategy } from "@/components/ClosedStrategy";
import { PutMap } from "@/components/PutMap";
import { isBoughtPut, isSpreadLeg, putGroups, putsAtRisk } from "@/lib/puts";
import { daysToExpiry, fmtMoney, optionBasis, optionNetValue, optionPnl } from "@/lib/calc";
import { CSP_DEFAULT_DIR, LEAP_DEFAULT_DIR, nextSort, sortCsps, sortLeaps, type Sort, type SortDir } from "@/lib/option-sort";
import { buildSpreads, type Spread } from "@/lib/spread";
import type { ClosedCoveredCall, ClosedLeap, ClosedSpread, OptionPosition } from "@/lib/types";
import { SimulateControls } from "@/components/SimulateControls";
import { useIvSkew } from "@/lib/simConfig";
import { simulatePosition, hasSimulatableMove } from "@/lib/simulate";
import { SimValue } from "@/components/SimValue";

type Status = "open" | "closed";

const SPREAD_DEFAULT_DIR: Record<string, SortDir> = {
  ticker: "asc", dte: "asc", risk: "desc", plpct: "desc", pldollar: "desc", tostrike: "asc", yr: "desc",
  bb: "asc",
};
function spreadSortVal(sp: Spread, key: string): number | string {
  switch (key) {
    case "ticker": return sp.symbol;
    case "bb": return sp.short.bbSigma ?? Infinity;
    case "dte": return sp.dte;
    case "risk": return sp.collateral;
    case "plpct": return sp.pnlPct;
    case "pldollar": return sp.pnl;
    case "tostrike": return sp.toStrike ?? Infinity;
    case "yr": return sp.yr;
    default: return 0;
  }
}
function sortSpreads(items: Spread[], sort: Sort): Spread[] {
  return [...items].sort((a, b) => {
    const va = spreadSortVal(a, sort.key);
    const vb = spreadSortVal(b, sort.key);
    const aMiss = typeof va === "number" && !isFinite(va);
    const bMiss = typeof vb === "number" && !isFinite(vb);
    if (aMiss || bMiss) return aMiss === bMiss ? 0 : aMiss ? 1 : -1;
    const r = typeof va === "string" ? va.localeCompare(vb as string) : (va as number) - (vb as number);
    return sort.dir === "asc" ? r : -r;
  });
}

export function StrategyTypeView({
  type,
  open: rawOpen,
  closedCovered,
  closedSpreads,
  closedPuts = [],
  initialStatus = "open",
  statusFromUrl = false,
  closedMode,
  closedMonths,
  closedUntil,
  costBasisBySymbol,
}: {
  type: "covered" | "spread";
  open: OptionPosition[];
  closedCovered: ClosedCoveredCall[];
  closedSpreads: ClosedSpread[];
  closedPuts?: ClosedLeap[]; // spread view only: bought puts, closed
  initialStatus?: Status;
  statusFromUrl?: boolean; // true when ?view= set it — then it wins over persisted
  closedMode?: "all" | "ytd" | "months" | "week" | "today";
  closedMonths?: number; closedUntil?: number;
  // Underlying average cost per share, keyed by uppercase symbol — supplied by
  // the covered-call page so a strike under the basis can carry a BC tag.
  costBasisBySymbol?: Record<string, number>;
}) {
  const [status, setStatus] = usePersistentState<Status>("strategy-status", initialStatus, statusFromUrl);
  const [sort, setSort] = usePersistentState<Sort>("strategy-sort", { key: "yr", dir: "asc" });
  const [putSort, setPutSort] = usePersistentState<Sort>("puts-sort", { key: "dte", dir: "asc" });
  // Covered calls render the CSP column set, so they sort by the CSP keys;
  // spreads sort per-vertical on their own keys (risk instead of collateral).
  const onSort = (key: string) =>
    setSort((s) => nextSort(s, key, type === "covered" ? CSP_DEFAULT_DIR : SPREAD_DEFAULT_DIR));

  // After-hours Simulate: re-price open legs from the live underlying. Spreads rebuild
  // from these legs (buildSpreads below), so the whole view follows.
  const [sim, setSim] = useState(false);
  const [ivSkew] = useIvSkew();
  const canSim = hasSimulatableMove(rawOpen);
  const open = sim && canSim ? rawOpen.map((o) => simulatePosition(o, { ivSkew })) : rawOpen;
  const simToggle =
    rawOpen.length > 0 ? (
      <SimulateControls on={sim && canSim} onToggle={() => setSim((v) => !v)} disabled={!canSim} />
    ) : undefined;

  const noun = type === "covered" ? "covered call" : "put or spread";
  const closedCount = type === "covered" ? closedCovered.length : closedSpreads.length + closedPuts.length;

  // Covered-call aggregates (per leg).
  const premium = open.reduce((s, o) => s + optionBasis(o), 0);
  const pnl = open.reduce((s, o) => s + optionPnl(o), 0);
  const rawPnl = rawOpen.reduce((s, o) => s + optionPnl(o), 0); // pre-sim, for before/after
  const rawById = new Map(rawOpen.map((o) => [o.id, o])); // pre-sim legs by id, for row before/after

  // Spread aggregates (per complete vertical). Action filtering removed — all open
  // verticals show; sorting still applies.
  const { spreads, orphans } = type === "spread" ? buildSpreads(open.filter(isSpreadLeg)) : { spreads: [], orphans: [] };
  const puts = type === "spread" ? open.filter(isBoughtPut) : [];
  const bought = sortSpreads(spreads.filter((s) => !s.isCredit), sort);
  const sold = sortSpreads(spreads.filter((s) => s.isCredit), sort);
  const openCount = type === "spread" ? puts.length + spreads.length + orphans.length : open.length;
  // Pre-sim verticals by id, for before/after.
  const rawSpreadById = new Map(
    (type === "spread" ? buildSpreads(rawOpen.filter(isSpreadLeg)).spreads : []).map((s) => [s.id, s]),
  );
  const netWorth = open.reduce((s, o) => s + optionNetValue(o), 0);
  const netWorthReal = rawOpen.reduce((s, o) => s + optionNetValue(o), 0);
  const nextOut = [...open].sort((a, b) => a.expiration.localeCompare(b.expiration))[0];
  const nextDays = nextOut ? daysToExpiry(nextOut.expiration) : 0;

  return (
    <div>
      <div className="mt-4 flex gap-1 rounded-xl border border-border bg-surface p-1">
        {(
          [
            { key: "open" as const, label: `Open · ${openCount}` },
            { key: "closed" as const, label: `Closed · ${closedCount}` },
          ]
        ).map((s) => (
          <button
            key={s.key}
            onClick={() => setStatus(s.key)}
            className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
              status === s.key ? "bg-surface-2 text-text" : "text-muted active:bg-surface-2/50"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {status === "open" ? (
        open.length === 0 ? (
          <Card className="mt-3 px-4 py-5 text-center text-sm text-muted">No open {noun} positions in this account.</Card>
        ) : type === "covered" ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Stat label="Premium value" value={<Amt>{fmtMoney(premium)}</Amt>} sub="collected" />
              <Stat label="Gain/Loss" value={<SimValue oldV={rawPnl} newV={pnl} signed />} sub="unrealized" />
            </div>
            {sim && canSim && (
              <p className="mt-2 px-1 text-[10px] leading-snug text-amber-300/90">
                Projected from the current underlying (after-hours) via Δ/Γ — estimates, not Schwab close values.
              </p>
            )}
            <OpenGroupCard
              title="Covered Calls"
              note="short calls against stock · tap a column header to sort"
              items={sortCsps(open, sort)}
              variant="csp"
              action={simToggle}
              sort={sort}
              onSort={onSort}
              realById={rawById}
              sim={sim && canSim}
              costBasisBySymbol={costBasisBySymbol}
            />
          </>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Stat label="Worth now" value={<SimValue oldV={netWorthReal} newV={netWorth} signed={netWorthReal < 0 || netWorth < 0} />} sub={`${openCount} open`} />
              <Stat label="Gain/Loss" value={<SimValue oldV={rawPnl} newV={pnl} signed />} sub="unrealized" />
              <Stat label="Most you can lose" value={<Amt>{fmtMoney(putsAtRisk(puts, spreads))}</Amt>} sub="from your entry prices" />
              <Stat label="Next to expire" value={`${nextDays} day${nextDays === 1 ? "" : "s"}`} sub={nextOut ? `${nextOut.symbol} · ${nextOut.expiration}` : undefined} />
            </div>
            {sim && canSim && (
              <p className="mt-2 px-1 text-[10px] leading-snug text-amber-300/90">
                Projected from the current underlying (after-hours) via Δ/Γ — estimates, not Schwab close values.
              </p>
            )}
            <PutMap groups={putGroups(puts, spreads, daysToExpiry)} />
            {puts.length > 0 && (
              <OpenGroupCard
                title="Bought puts"
                note="tap a column header to sort, or a row for details"
                items={sortLeaps(puts, putSort)}
                variant="long"
                action={simToggle}
                sort={putSort}
                onSort={(key) => setPutSort((s) => nextSort(s, key, LEAP_DEFAULT_DIR))}
                realById={rawById}
                sim={sim && canSim}
              />
            )}
            {bought.length > 0 && (
              <SpreadGroupCard title="Bought spreads" note="you paid to open these" spreads={bought} sort={sort} onSort={onSort} action={puts.length === 0 ? simToggle : undefined} realById={rawSpreadById} sim={sim && canSim} />
            )}
            {sold.length > 0 && (
              <SpreadGroupCard title="Sold spreads" note="you collected a credit to open these" spreads={sold} sort={sort} onSort={onSort} action={puts.length + bought.length === 0 ? simToggle : undefined} realById={rawSpreadById} sim={sim && canSim} />
            )}
            {orphans.length > 0 && (
              <OpenGroupCard title="Unpaired legs" note="couldn't match into a spread" items={orphans} variant="long" />
            )}
          </>
        )
      ) : (
        <ClosedStrategy kind={type} items={type === "covered" ? closedCovered : [...closedPuts, ...closedSpreads]} initialMode={closedMode} initialMonths={closedMonths} initialUntil={closedUntil} />
      )}

      {type === "spread" && (
        <Link href="/hedge" className="mt-3 block active:opacity-80">
          <Card className="flex items-center justify-between px-4 py-3">
            <span className="text-sm font-medium">
              When to sell or roll each hedge <span className="font-normal text-muted">in the Hedge Desk</span>
            </span>
            <span className="text-muted">›</span>
          </Card>
        </Link>
      )}

      {/* Find new — jumps to the matching Research vehicle */}
      <Link
        href={`/research?vehicle=${type === "spread" ? encodeURIComponent("Bull Put Spread") : "Covered"}`}
        className="mt-3 block active:opacity-80"
      >
        <Card className="flex items-center justify-between px-4 py-3">
          <span className="text-sm font-medium">
            Find new {type === "spread" ? "bull put spread" : "covered call"}{" "}
            <span className="font-normal text-muted">in Research</span>
          </span>
          <span className="text-muted">›</span>
        </Card>
      </Link>
    </div>
  );
}
