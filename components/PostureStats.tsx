"use client";

// The VIX page's allocation cards: the framework target band (Cash / Invested) with
// a "now X%" bubble showing where the portfolio actually sits. Client-side so the
// "now" figure honors the same margin-aware toggle as the PortfolioFit card below.
// Liquidity-only on a margin account reads below 0% cash and above 100% invested.
import { Stat } from "@/components/ui";
import { useMarginMode } from "@/components/margin-mode";
import { computeFit, fitPct } from "@/lib/fit";
import type { VixAssessment } from "@/lib/vix";

export function PostureStats({
  a,
  uncommitted,
  totalValue,
  optionsBuyingPower,
}: {
  a: VixAssessment;
  uncommitted: number; // cash after commitments, signed (calc.netCashValue)
  totalValue: number;
  optionsBuyingPower: number;
}) {
  const { marginAware } = useMarginMode();
  const fit = computeFit({ uncommitted, totalValue, optionsBuyingPower }, marginAware);
  return (
    <>
      <Stat
        label="Cash target"
        value={a.cashRange}
        sub="framework band"
        pct={`now ${fitPct(fit.reserve)}`}
      />
      <Stat
        label="Invested target"
        value={a.investedRange}
        sub="framework band"
        pct={`now ${fitPct(fit.deployed)}`}
      />
    </>
  );
}
