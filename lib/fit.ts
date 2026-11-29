// Shared "portfolio fit" math for the VIX framework, used by the home card and
// the VIX page so they always agree.
//
// Reserve = dry powder ÷ base.
//   • Liquidity-only (marginAware = false): dry powder is cash after commitments,
//     SIGNED, and the base is total account value. An account on margin has
//     negative dry powder: at 150% deployed the reserve reads −50%, and reaching a
//     10% cash floor means freeing 60% of the account, not 10%.
//   • Margin-aware (marginAware = true): add options buying power to the free cash
//     (it's real deployable capacity), but the base stays the total account value —
//     the VIX target is a share of the account, so OBP must not dilute the
//     denominator. The borrowed amount is not taken off again here: the broker's
//     buying power is already net of the margin in use.
//
// `uncommitted` is the signed figure from calc.netCashValue (net of CSP/spread
// collateral, incl. money-market sweep). Callers pass it in rather than re-deriving
// cash − collateral here, so the reserve always matches the Cash slice of the
// allocation pie (which is the same figure, floored at zero).

export interface FitInputs {
  uncommitted: number; // cash after commitments, signed (calc.netCashValue)
  totalValue: number;
  optionsBuyingPower: number;
}

export interface FitResult {
  uncommitted: number; // free cash, never below zero
  borrowed: number; // commitments beyond the account's cash; 0 when not on margin
  optionsBuyingPower: number; // OBP actually counted (0 when liquidity-only)
  dryPowder: number; // reserve numerator; below zero when liquidity-only and on margin
  base: number; // reserve denominator
  reserve: number; // share of base, at most 1; below zero when liquidity-only and on margin
  deployed: number; // 1 − reserve; above 1 when on margin
}

export function computeFit(i: FitInputs, marginAware: boolean): FitResult {
  const net = Number.isFinite(i.uncommitted) ? i.uncommitted : 0;
  const uncommitted = Math.max(0, net);
  const borrowed = Math.max(0, -net);
  const obp = marginAware ? Math.max(0, i.optionsBuyingPower || 0) : 0;
  const dryPowder = marginAware ? uncommitted + obp : net;
  const base = i.totalValue; // account value; OBP lifts dry powder, not the base
  const reserve = base > 0 ? Math.min(1, dryPowder / base) : 1;
  return {
    uncommitted,
    borrowed,
    optionsBuyingPower: obp,
    dryPowder,
    base,
    reserve,
    deployed: 1 - reserve,
  };
}

/** Dollars to free up to reach a cash floor (a share of the account). Selling a
 *  position or closing a put moves its capital from deployed to cash one for one,
 *  so the gap is the floor plus anything borrowed. 0 when already at or above it. */
export function raiseToReach(fit: FitResult, floorPct: number): number {
  return Math.max(0, floorPct * fit.base - fit.dryPowder);
}

/** Whole-percent label with a real minus sign, for shares that can go negative. */
export function fitPct(share: number): string {
  const n = Math.round(share * 100);
  return `${n < 0 ? "−" : ""}${Math.abs(n)}%`;
}
