"use client";

import { useMarginMode } from "@/components/margin-mode";
import { computeFit, raiseToReach } from "@/lib/fit";
import { fmtMoney } from "@/lib/calc";

// The "Available: X%, Raise $Y" line under the VIX chip. Driven by computeFit so
// it tracks the Liquidity-only / Liquidity + Options BP toggle: in margin mode the
// options buying power counts as available funds (raising Available, shrinking Raise).
// Liquidity-only on a margin account has nothing available, so the line reads how
// far past the account it is deployed, and Raise covers that plus the cash floor.
export function AvailableCash({
  uncommitted,
  totalValue,
  optionsBuyingPower,
  targetLow,
  targetHigh,
}: {
  uncommitted: number; // cash after commitments, signed (calc.netCashValue)
  totalValue: number;
  optionsBuyingPower: number;
  targetLow: number; // cash band low, e.g. 0.20
  targetHigh: number; // cash band high, e.g. 0.25
}) {
  const { marginAware } = useMarginMode();
  const fit = computeFit({ uncommitted, totalValue, optionsBuyingPower }, marginAware);
  const raise = raiseToReach(fit, targetLow); // to reach the band floor
  const deploy = Math.max(0, fit.dryPowder - targetHigh * fit.base); // excess over the band top
  const onMargin = fit.reserve < 0;

  return (
    <div className="text-[11px] text-muted">
      {onMargin ? (
        <span className="text-rose-300">On margin: {(-fit.reserve * 100).toFixed(1)}%</span>
      ) : (
        <>Available: {(fit.reserve * 100).toFixed(1)}%</>
      )}
      {raise > 0 && (
        <>
          , <span className="font-medium text-amber-300">Raise {fmtMoney(raise)}</span>
        </>
      )}
      {raise === 0 && deploy > 0 && (
        <>
          , <span className="font-medium text-emerald-300">Deploy {fmtMoney(deploy)}</span>
        </>
      )}
      {raise === 0 && deploy === 0 && <> · in range</>}
    </div>
  );
}
