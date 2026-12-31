// One reading of the Hedge Desk for one account: the dial, the hedge book, the
// budget, what to buy and what needs doing. The page shows it; the daily run
// (lib/hedge-daily.ts) works the same reading out with nobody watching, so the two
// can never disagree. Nothing here reads a request, so it can run from a timer.
//
// Server-only.
import type { AccountData, ClosedLeap, ClosedSpread } from "./types";
import { getVixSnapshot } from "./vix-data";
import { getHedgeDesk } from "./hedge-desk";
import { freshManualVx, readHedgeSettings, type HedgeSettings } from "./hedge-settings";
import { marketDay, type HedgeLogLine } from "./hedge-log";
import {
  SETTING_LABEL,
  bookFlags,
  clipWaits,
  exposureCeiling,
  hedgeBook,
  hedgeBudget,
  hedgeCover,
  hedgePlan,
  hedgeSpend,
  readDial,
  realExposure,
  rollTarget,
  rollWords,
  vxnZone,
  type ClipWait,
  type HedgeSetting,
  type RollTarget,
} from "./hedge-playbook";

export interface HedgeReadingInput {
  id: string; // the account, or the Combined View's id
  data: AccountData;
  example: boolean;
  closedLongs: ClosedLeap[];
  closedSpreads: ClosedSpread[];
  sim?: HedgeSetting | null; // preview the budget, the plan and the ceiling as another setting
  today?: Date;
  last?: string | null; // the setting on the last log line before today; a tie leaves the dial there
}

export async function hedgeReading(i: HedgeReadingInput) {
  const { id, data, example } = i;
  const sim = i.sim ?? null;
  const today = i.today ?? new Date();
  const vixSnap = getVixSnapshot(example);
  const desk = await getHedgeDesk(example);

  const vix = vixSnap?.inputs.vix ?? null;
  const vxn = vixSnap?.inputs.vxn ?? null;
  const vix3m = vixSnap?.inputs.vix3m ?? null;
  const total = data.summary.totalValue;
  // What the user has set by hand: the account's high-water mark and the VIX futures.
  const settings: HedgeSettings = example ? {} : readHedgeSettings();
  const manualHigh = settings.highWater?.[id] ?? null;
  const manualVx = freshManualVx(settings);
  // Best value on record: the snapshot's value history and today. A mark set by hand replaces the history.
  const recordedHigh = Math.max(total, ...data.valueHistory.map((p) => p.value).filter((v) => Number.isFinite(v)));
  const high = manualHigh != null ? Math.max(manualHigh, total) : recordedHigh;
  const drawdown = high > 0 ? Math.max(0, (high - total) / high) : null;
  // The curve: futures typed in by hand win while fresh, then the bridge's quotes, then Sensa's option-implied pair.
  const vxFront = manualVx ? manualVx.front : desk.vxFront;
  const vxNext = manualVx ? manualVx.next : desk.vxNext;
  const curveFrom: "hand" | "futures" | "options" | null = manualVx ? "hand" : desk.curveFrom;

  const dial = readDial({ vxn, vix, vxFront, vxNext, vix3m, drawdown, last: i.last });
  const live = dial.setting;
  const setting = sim ?? live;
  // The closed trades tell the book what has already been sold of a hedge still open.
  const lots = hedgeBook(data, vix, today, { longs: i.closedLongs, spreads: i.closedSpreads });
  // Closed index-put trades the user has marked as trades, not hedges.
  const spend = hedgeSpend(lots, i.closedLongs, i.closedSpreads, today, new Set(settings.notHedges?.[id] ?? []));
  const closedCounted = spend.closed.filter((h) => h.counted);
  const zone = vxnZone(vxn);
  const exposure = realExposure(data, exposureCeiling(setting), lots);
  const flags = bookFlags(lots, total, high);
  const cover = hedgeCover(lots, exposure, total, high);
  const budget = setting ? hedgeBudget(setting, total, lots, spend) : null;
  const plan = setting && budget ? hedgePlan({ setting, spots: desk.spots, chains: desk.chains, gap: dial.gap, vixFuture: vxFront, clip: budget.clip, today }) : null;
  const jumped = desk.volJump != null && desk.volJump >= 15;
  // A fund whose newest hedge was bought too recently for the round's next piece.
  const day = marketDay(today);
  const waits: Record<string, ClipWait> = setting ? clipWaits(setting, lots, day) : {};
  const toSell = lots.filter((l) => l.action.tone === "sell").length;
  const toRoll = lots.filter((l) => l.action.tone === "roll").length;
  // The playbook's own book: a long-dated hedge is listed with the rest but is not paid for from this budget.
  const ownLots = lots.filter((l) => l.layer !== "long");
  const bookCost = ownLots.reduce((s, l) => s + l.cost, 0);
  const bookValue = ownLots.reduce((s, l) => s + l.value, 0);
  // Where each hedge on the roll rung goes: the same strikes further out, priced when there is a chain for the fund.
  const rolls: Record<string, RollTarget> = {};
  for (const l of lots) {
    if (l.action.tone !== "roll") continue;
    const target = rollTarget(l, l.sym === "QQQ" ? desk.chains.QQQ : l.sym === "SMH" ? desk.chains.SMH : null, today);
    if (target) rolls[l.id] = target;
  }

  return {
    rolls,
    today,
    desk,
    vix,
    vxn,
    vix3m,
    total,
    manualHigh,
    manualVx,
    recordedHigh,
    high,
    drawdown,
    vxFront,
    vxNext,
    curveFrom,
    dial,
    live,
    setting,
    lots,
    spend,
    closedCounted,
    zone,
    exposure,
    flags,
    cover,
    budget,
    plan,
    jumped,
    day,
    waits,
    toSell,
    toRoll,
    bookCost,
    bookValue,
  };
}

export type HedgeReading = Awaited<ReturnType<typeof hedgeReading>>;

/** The day's line for the log, from the live reading. Null when there is no reading. */
export function hedgeLogLine(r: HedgeReading, account: string): Omit<HedgeLogLine, "note"> | null {
  if (!r.live) return null;
  return {
    date: marketDay(r.today),
    account,
    at: r.today.toISOString(),
    setting: r.live,
    vxn: r.vxn,
    vix: r.vix,
    gap: r.dial.gap,
    curve: r.dial.signals[2].reading,
    drawdown: r.drawdown,
    total: r.total,
    spentQuarter: r.spend.quarter,
    spentYear: r.spend.year,
    bookCost: r.bookCost,
    bookValue: r.bookValue,
    exposure: r.exposure.pct,
    toSell: r.toSell,
  };
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const isSetting = (s: string): s is HedgeSetting => s in SETTING_LABEL;

/** What the reading leaves for a person: a dial that has moved, hedges to sell or
 *  roll, a hedge priced under its skip line with room to buy it, exposure over the
 *  ceiling. Empty when the routine found nothing to act on. */
export function hedgeNeeds(r: HedgeReading, previousSetting: string | null = null): string[] {
  const out: string[] = [];
  if (r.live && previousSetting && previousSetting !== r.live && isSetting(previousSetting)) {
    out.push(`The dial moved from ${SETTING_LABEL[previousSetting]} to ${SETTING_LABEL[r.live]}.`);
  }
  for (const l of r.lots) {
    if (l.action.tone === "sell") out.push(`${l.label} ×${l.qty}: ${l.action.text}. ${l.action.why}`);
    else if (l.action.tone === "roll") out.push(`${l.label} ×${l.qty}: ${l.action.why}${r.rolls[l.id] ? ` ${rollWords(l, r.rolls[l.id])}` : ""}`);
  }
  out.push(...r.flags);
  if (r.plan && r.budget && r.budget.room > 0 && !r.jumped) {
    for (const line of r.plan.lines) {
      const q = line.quote;
      if (!q || !q.ok || q.contracts < 1 || r.waits[line.sym]) continue;
      const strikes = q.shortStrike != null ? `${q.longStrike}/${q.shortStrike} put spread` : `${q.longStrike} put`;
      const expires = new Date(`${q.exp}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
      const skip = line.maxPrice != null ? ` That is under the $${line.maxPrice.toFixed(2)} skip line, so this piece is a buy.` : "";
      out.push(
        `Buy ${q.contracts} ${line.sym} ${strikes}${q.contracts === 1 ? "" : "s"} expiring ${expires}, with a limit of $${q.price.toFixed(2)} a share: ${money(q.cost)} in all.${skip}`,
      );
    }
  }
  if (r.exposure.over > 0 && r.exposure.ceiling != null) {
    out.push(`Real exposure is ${money(r.exposure.over)} over the ${Math.round(r.exposure.ceiling * 100)}% ceiling. The playbook's answer is to stop adding exposure, not to buy more insurance.`);
  }
  return out;
}
