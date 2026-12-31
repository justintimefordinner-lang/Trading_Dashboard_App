// The Hedge Desk: the hedge playbook read against the selected account.
//
// Top to bottom it follows the playbook's own Friday routine: set the dial from
// four numbers, see what this round may spend and what it buys, run the cash-in
// ladder over the hedges already owned, check real exposure against its ceiling,
// then tick the routine off. The reference sections underneath are the playbook's
// tables, restated. Read-only: nothing here places or gates a trade.
import type { ReactNode } from "react";
import Link from "next/link";
import { Card, PageHeader, SectionTitle } from "@/components/ui";
import { Donut, type DonutSlice } from "@/components/charts";
import { CopyText, HedgeCountToggle, HighWaterForm, LogNote, RefreshQuotes, RunRoutineNow, VixFuturesForm } from "@/components/HedgeControls";
import { ShowAmounts } from "@/components/privacy";
import { AccountSwitcher } from "@/components/AccountSwitcher";
import { DataRefresh, FeedBadge } from "@/components/DataRefresh";
import { HedgeChecklist, type RoutineStep } from "@/components/HedgeChecklist";
import { PositionedCard } from "@/components/PositionedCard";
import { SensaTickerLinks } from "@/components/SensaLinks";
import { getSnapshot } from "@/lib/snapshot";
import { getSelectedAccount } from "@/lib/account";
import { appFeed } from "@/lib/refresh-status";
import { getClosedLeaps } from "@/lib/leaps-closed";
import { getClosedSpreads } from "@/lib/spreads-closed";
import { refreshSensaIfStale, sensaDeskStatus } from "@/lib/sensa-desk";
import { sensaAuthStatus } from "@/lib/sensa-auth";
import { MANUAL_VX_DAYS } from "@/lib/hedge-settings";
import { marketDay, readHedgeLog, recordHedgeLog } from "@/lib/hedge-log";
import { hedgeLogLine, hedgeNeeds, hedgeReading } from "@/lib/hedge-reading";
import { HEDGE_RUNS, hedgeDailyStatus } from "@/lib/hedge-daily";
import { exampleHedgeLog } from "@/lib/example-hedge";
import { hedgeBrief, type BriefVerb } from "@/lib/hedge-brief";
import { fmtMoney, netCashValue } from "@/lib/calc";
import { getVixSnapshot } from "@/lib/vix-data";
import type { PositionedInput } from "@/lib/positioned";
import {
  BOOK_CAP,
  BUDGET,
  CATCH_UP,
  CEILING,
  CLIPS,
  CRASH_FALL,
  CRASH_VIX,
  POSITION_FLAG,
  rollWords,
  SETTINGS,
  SETTING_DOES,
  SETTING_LABEL,
  SETTING_TONE,
  VXN_ZONES,
  YEARLY_CAP,
  type HedgeLot,
  type HedgeSetting,
  type LadderTone,
  type ClipWait,
  type PlanLine,
} from "@/lib/hedge-playbook";

export const dynamic = "force-dynamic";

const usd = (n: number) => fmtMoney(Math.round(n));
const signed = (n: number) => `${n < 0 ? "−" : "+"}${fmtMoney(Math.abs(Math.round(n)))}`;
const pct = (n: number, digits = 0) => `${(n * 100).toFixed(digits)}%`;
const price = (n: number) => `$${n.toFixed(2)}`;

function day(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function stamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Denver" });
}

/** When a VXN reading was taken, and whether that was a close or mid-session. */
function vxnWhen(liveAt: string | undefined, example: boolean): string {
  if (example) return "example reading";
  if (!liveAt) return "last close from the data bridge";
  const d = new Date(liveAt);
  const ny = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const get = (t: string) => ny.find((p) => p.type === t)?.value ?? "";
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  const open = !["Sat", "Sun"].includes(get("weekday")) && mins >= 570 && mins < 960;
  return open ? `${stamp(liveAt)}, intraday` : `close, read ${stamp(liveAt)}`;
}

const HEDGE_KIND: Record<HedgeLot["type"], string> = { put: "put", "put-spread": "put spread", "vix-call-spread": "call spread", "vix-call": "call" };

// "before the open (8:55 am New York time), midday (12:00 pm Mountain time), after the close (4:20 pm New York time)"
const RUN_TIMES = HEDGE_RUNS.map((r) => `${r.label} (${r.clock})`).join(", ");

const BRIEF_TONE: Record<BriefVerb, string> = {
  SELL: "text-emerald-300",
  ROLL: "text-sky-300",
  LEAVE: "text-muted",
  HOLD: "text-muted",
  BUY: "text-amber-300",
};

const LADDER_TONE: Record<LadderTone, string> = {
  sell: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  roll: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  expire: "bg-surface-2 text-muted ring-border",
  hold: "bg-surface-2 text-muted ring-border",
};

// ---- The playbook's tables, restated ---------------------------------------
const BUYS_PER_100K: Record<HedgeSetting, string> = {
  calm: "2 QQQ puts, 90 days out, 12% below the market",
  uneasy: "1 QQQ put spread 45 days out, 1 far put and 2 VIX call spreads",
  stressed: "1 put spread, or 1 crisis spread 10% / 20% below the market",
  crisis: "A 1–2 week floor put at most",
};

const WHAT_WE_BUY: { setting: HedgeSetting; main: string; crash: string; skip: string; when: string }[] = [
  {
    setting: "calm",
    main: "QQQ puts 2–3 months out, 10–12% below the market. The same on SMH, 15–18% below.",
    crash: "A VIX 20/35 call spread while VIX futures are under 19, unless the VXN − VIX gap is over 8.",
    skip: "QQQ put over 1.4% of QQQ's price. SMH put over 2.8% of SMH's price. VIX spread over $1.50.",
    when: "A third of the budget on each of three Fridays. Extra any week VIX closes under 15.",
  },
  {
    setting: "uneasy",
    main: "QQQ put spreads 6–8 weeks out: buy a put 1% below the market, sell one 7% below. On SMH, buy 1% below and sell 14% below.",
    crash: "One far QQQ put, 12% below the market. A VIX 25/45 call spread too, unless the VXN − VIX gap is over 8.",
    skip: "QQQ spread over 2.1% of QQQ's price. SMH spread over 4.2% of SMH's price. Either one over $16. VIX spread over $2.25.",
    when: "Two halves, 2–3 days apart. Never on a day VIX or VXN is up more than 15%.",
  },
  {
    setting: "stressed",
    main: "Keep the put spreads already on and the last 40% of the far puts bought in Calm. New money only into a crisis spread, 6–10 weeks out: buy a put 10% below, sell one 20% below.",
    crash: "Nothing new. Sell 30% of any far put, or half of any VIX spread, that has doubled.",
    skip: "Any spread over $16. Crisis spread over 0.8% of QQQ's price, or 1.6% of SMH's.",
    when: "Any day the crisis spread is under its skip line, up days included. A green day is preferred, because the same hedge costs less when the market is up. Two halves 2–3 days apart; a third piece only on a 3%+ down day or a new low (QQQ, or SMH for the SMH spread, closing below its lowest close since the selloff began). Never on a day VIX or VXN is up more than 15%.",
  },
  {
    setting: "crisis",
    main: "Nothing new.",
    crash: "A 1–2 week put 3–5% below the market, as a floor while the other hedges are being sold.",
    skip: "Floor put over 1% of the price for each week it runs.",
    when: "Sell hedges into the spike. New cash goes to work per the cash sheet.",
  },
];

const DESK_NUMBERS: [string, string][] = [
  ["Exit: put spread", "Sell half when it is worth 2× what it cost. Sell all at 80% of its width, or when VIX closes at 40 or above."],
  ["Exit: far put", "Sell 30% at 2× cost and 30% at 4×. The last 40% is the emergency clip: it is not sold until VIX has reached 40, and from there the exit is a judgment call. If VIX never gets there, roll it at 30 days to expiry. The dial reaching Crisis does not by itself sell the clip."],
  ["Exit: floor put", "Sell half at 2× cost. Sell all at 4× cost, or at VIX 40 or above. Otherwise it runs out; it is never rolled."],
  ["Exit: VIX call spread", "Sell half at 2× cost. Sell all at 80% of its width, or at VIX 40 or above. Always out by the Friday before its settlement Wednesday."],
  ["Account-based exits", "Hedges up 2.5% of the account: sell half of each spread. Hedges have covered a quarter of the loss: sell half of the book, keep half."],
  ["Roll", "A spread or put that is paying with 10 days to expiry is rolled to a similar one further out. One that is near worthless is left to expire."],
  ["QQQ / SMH split", "Half and half by dollars. 60% QQQ and 40% SMH when the VXN − VIX gap is over 8. SMH insurance costs about twice QQQ's, so SMH gets spreads."],
  ["Clip timing", "Two halves 2–3 days apart. Calm keeps its own pacing: a third of the budget on each of three Fridays, with extra any week VIX closes under 15. Any day the hedge is under its skip line, up days included: green days are preferred, because the same hedge costs less when the market is up. That sits alongside Calm's pacing, not in place of it. A third piece only on a 3%+ down day or a new low. A new low is QQQ, or SMH for an SMH hedge, closing below its lowest close since the current selloff began: not a 52-week low, and not the account value. In every setting, never on a day VIX or VXN is up more than 15%: buying on any day does not lift that. Work orders from 7:00 a.m. Pacific, not at the open."],
  ["Limit prices", "Buy at the mid plus a third of the bid-ask spread. Sell at the mid minus a third. Never chase."],
  ["After a sale", "Half of every profit funds the next round; half stays in cash as protection already collected. It is not spent the same week on more insurance at panic prices. Buy again only on a new low, or when the dial moves back to Calm or Uneasy."],
  ["Stock-equivalents", "A sold put counts as about 30% of the stock (its delta when known). A LEAPS call counts as about 75%. A leveraged fund counts at its leverage."],
  ["Ceilings and caps", "Real exposure: 80% in Calm, 95% in Uneasy, 100% in Stressed and Crisis. Hedge cost: 5% of the account a year, a hard stop until January. It is counted as what hedging has cost: premium paid for the hedges still open, plus what the closed ones lost between them. A hedge still open on January 1 carries into the new year at its cost. (The playbook words its budget as premium paid; this desk counts the net cost, at the owner's choice.) Premium at risk in the whole hedge book: 3% of the account at any time."],
];

const WHEEL_RULES: string[] = [
  "A cash-secured put is a promise to buy stock. Assigned in a crash, 30% of a stock becomes 100% of it overnight. In Stressed and Crisis every new put sold is paired with a hedge that is already in profit.",
  "The LEAPS are not hedged. As the market falls a LEAPS call acts like less and less stock, so it shrinks its own risk. The shares and the sold puts are what get hedged.",
  "Hedges are sized to real exposure, not to the share invested. Roughly, every extra $45,000 of stock-equivalent taken on through sold puts needs one more QQQ put spread.",
];

const GO_WRONG: [string, string, string][] = [
  ["Slow bleed, no panic", "The market drifts down 12% over four months and VXN never gets above 30. The far puts expire worthless three rounds running.", "Uneasy moves half the money into put spreads, which pay on a slow grind. The yearly cap stops the bleed."],
  ["Chips crash, the index yawns", "SMH down 20%, QQQ down 5%, VIX at 24.", "Half the hedges are always on SMH. VIX products stay small and are switched off when the fear is tech-only."],
  ["Crash, then a V-shaped bounce", "Down 10% in a week, back to down 3% by expiry.", "The fast hedges are sold at the first full trigger. They are never held to expiry."],
  ["Paying up after the first drop", "Buying puts at panic prices because it finally feels necessary.", "The skip lines are hard numbers, and Stressed only allows spreads."],
  ["Far puts bleed in a calm year", "Four quarters of 90-day puts expire with nothing to show.", "They are bought only while VXN is under 22 and kept to about $500–$700 per $100,000 a quarter. That is the price of never being uninsured."],
  ["No fair price on the way out", "Far puts quoted very wide on the day they need selling.", "Sell in thirds through the day, never at the open."],
  ["Getting lazy after a win", "Skipping the Calm restock because the last hedge paid.", "Half the profit is already set aside for the next round, and the Friday routine runs regardless."],
];

const WORDS: [string, string][] = [
  ["Put", "A contract that pays if a stock or fund falls below a set price (the strike) by a set date. One contract covers 100 shares."],
  ["Put spread", "Buying one put and selling another at a lower strike. Cheaper than a plain put, with the payout capped at the gap between the strikes."],
  ["Crisis spread", "A put spread set far below the market: buy 10% below, sell 20% below. Cheap crash cover that cannot lose more than it costs."],
  ["VIX", "The fear gauge for the S&P 500: the swing the market expects over the next 30 days."],
  ["VXN", "The same gauge for the Nasdaq-100. It normally runs 4–6 points above VIX."],
  ["VXN − VIX gap", "VXN minus VIX. Over 8 points means the fear is in tech specifically."],
  ["VIX futures curve", "Where VIX is priced next month against this month. Normally later months are higher; this month priced above next month means trouble is expected soon."],
  ["VIX call spread", "A capped bet that VIX will rise. It pays when the whole market panics and may not pay in a tech-only selloff."],
  ["Real exposure", "Shares, plus what the LEAPS calls and the sold puts behave like in stock terms, as a share of the account."],
  ["Drawdown", "How far the account is below its best value."],
  ["Cash in", "Sell a hedge that has gone up and keep the profit."],
  ["Roll", "Close an option that is about to expire and open a similar one further out."],
  ["Skip line", "The price above which that hedge is not bought this round."],
];

const TABS: { key: string; label: string }[] = [
  { key: "brief", label: "Brief & dial" },
  { key: "positions", label: "Positions & account" },
  { key: "hedges", label: "Open hedges" },
  { key: "market", label: "Market data" },
  { key: "log", label: "Daily log" },
  { key: "rules", label: "Rules" },
];

/** A link to the Hedge Desk that keeps the tab and the simulated setting. */
function deskHref(tab: string, sim: string | null): string {
  const p = new URLSearchParams();
  if (tab !== "brief") p.set("tab", tab);
  if (sim) p.set("as", sim);
  const s = p.toString();
  return s ? `/hedge?${s}` : "/hedge";
}

export default async function HedgePage({ searchParams }: { searchParams: Promise<{ tab?: string; as?: string }> }) {
  const query = await searchParams;
  const tab = TABS.some((t) => t.key === query.tab) ? (query.tab as string) : "brief";
  // Simulate: preview the budget, the plan and the ceiling as another setting.
  const sim: HedgeSetting | null = SETTINGS.find((s) => s === query.as) ?? null;
  const feed = await appFeed();
  const snap = await getSnapshot();
  const example = snap.meta.source === "example";
  const { id, data } = await getSelectedAccount(snap);
  // With a Sensa Market sign-in, top up its data in the background when it is stale.
  // Never awaited: this load reads whatever is on disk.
  if (!example) refreshSensaIfStale();
  const [closedLongs, closedSpreads] = await Promise.all([getClosedLeaps(), getClosedSpreads()]);
  // Everything the page shows is worked out in one place, shared with the daily run
  // (lib/hedge-daily.ts), so the two cannot disagree.
  // A tie leaves the dial at the setting logged on the last market day before this one.
  const last = example ? null : (readHedgeLog(id).find((l) => l.date < marketDay())?.setting ?? null);
  const reading = await hedgeReading({ id, data, example, closedLongs: closedLongs.closed, closedSpreads: closedSpreads.closed, sim, last });
  const { desk, vix, vxn, vix3m, total, manualHigh, manualVx, recordedHigh, high, drawdown, vxFront, vxNext, curveFrom, dial, live, setting } = reading;
  const { lots, spend, closedCounted, zone, exposure, flags, cover, budget, plan, jumped, waits, toSell, toRoll, bookCost, bookValue } = reading;
  const sensaConnected = !example && sensaAuthStatus().connected;
  // Sensa data lost: the saved sign-in was refused (reconnect), or the last fetch failed for another reason.
  const sensaStatus = sensaConnected ? sensaDeskStatus() : null;
  const sensaLost: "login" | "failed" | null = sensaStatus?.refused ? "login" : sensaStatus?.lastError && !sensaStatus.fetching ? "failed" : null;

  // The day's line in the log, always from the live reading, never a simulated one.
  // The daily run writes the same line after each close; opening the page refreshes it.
  const line = example ? null : hedgeLogLine(reading, id);
  if (line) recordHedgeLog(line);
  const log = example ? exampleHedgeLog(hedgeLogLine(reading, id)) : readHedgeLog(id).slice(0, 60);
  const daily = example ? null : hedgeDailyStatus();
  // What is left for a person, from the live reading (a simulated setting is a preview, not a to-do list).
  const previousSetting = log.find((l) => line != null && l.date < line.date)?.setting ?? null;
  const needs = sim ? [] : hedgeNeeds(reading, previousSetting);
  // The same reading as a short order list, in the shape the playbook's author sends each day.
  const brief = sim ? null : hedgeBrief(reading, previousSetting);
  const priced = plan != null && budget != null && budget.room > 0 && !jumped ? plan.lines.filter((l) => l.quote != null && l.quote.ok && l.quote.contracts >= 1) : [];
  const buyNow = priced.some((l) => !waits[l.sym]);
  // A piece that is priced and affordable but held back: the fund's last piece went in too recently.
  const heldBack = priced.map((l) => waits[l.sym]).find((w) => w != null) ?? null;

  const exposureParts: (DonutSlice & { note?: string })[] = [
    { label: "Shares", value: exposure.sharesPlain, color: "#3b82f6" },
    { label: "LEAPS calls", value: exposure.leaps, color: "#f97316" },
    { label: "Sold puts", value: exposure.soldPuts, color: "#10b981" },
    { label: "Leverage add-on", value: exposure.addOn, color: "#f59e0b", note: exposure.leveraged.map((l) => `${l.sym} ${l.x}×`).join(", ") },
  ];
  // How I'm positioned: cash against the VXN guide, and the hedges' worth and cost.
  const pulled = new Date(snap.meta.generatedAt);
  const position: PositionedInput = {
    date: marketDay(Number.isFinite(pulled.getTime()) ? pulled : reading.today),
    total,
    uncommitted: netCashValue(data.summary, data.equities, data.options),
    optionsBuyingPower: data.summary.optionsBuyingPower ?? 0,
    vxn: vxn != null ? { level: vxn, when: vxnWhen(getVixSnapshot(example)?.live?.vxn, example) } : null,
    hedges: lots.map((l) => ({
      id: l.id,
      expiration: l.expiration.slice(0, 10),
      sym: l.sym,
      qty: l.qty,
      strikes: l.shortStrike != null ? `${l.longStrike}/${l.shortStrike}` : String(l.longStrike),
      kind: HEDGE_KIND[l.type],
      value: l.value,
      cost: l.cost,
    })),
  };
  const share = (n: number) => (total > 0 ? pct(n / total, 1) : "—");

  // Names above the playbook's single-position line, all their legs together as stock.
  const byName = new Map<string, number>();
  for (const it of exposure.items) byName.set(it.sym, (byName.get(it.sym) ?? 0) + it.equiv);
  const bigNames = [...byName].filter(([, v]) => total > 0 && v / total > POSITION_FLAG).sort((a, b) => b[1] - a[1]);
  // Hedges sold this year, winners and losers apart.
  const soldThisYear = closedCounted.filter((h) => (h.closedAt ?? "").slice(0, 4) === reading.day.slice(0, 4));
  const won = soldThisYear.reduce((n, h) => n + Math.max(0, h.pnl), 0);
  const lost = soldThisYear.reduce((n, h) => n + Math.min(0, h.pnl), 0);

  const routine: RoutineStep[] = [
    {
      id: "numbers",
      text: "Write down VXN, VIX, the gap between them, this month's and next month's VIX futures, and the account against its best value.",
      now: `VXN ${vxn != null ? vxn.toFixed(1) : "—"} · VIX ${vix != null ? vix.toFixed(1) : "—"} · gap ${dial.gap != null ? dial.gap.toFixed(1) : "—"} · curve: ${dial.signals[2].reading} · account ${dial.signals[3].reading}`,
    },
    {
      id: "dial",
      text: "Set the dial. At least two of the four numbers must agree to move it. Note whether the VXN − VIX gap is over 8.",
      now: live ? `${SETTING_LABEL[live]}: ${dial.agree} of ${dial.read} numbers read ${SETTING_LABEL[live]} or worse. Gap ${dial.techOnly ? "over" : "not over"} 8.` : "No reading yet.",
    },
    {
      id: "exposure",
      text: "Add up real exposure (shares, LEAPS, sold puts) and check it against the ceiling for the setting.",
      now:
        exposure.pct != null && exposure.ceiling != null
          ? `${pct(exposure.pct)} of the account against a ${pct(exposure.ceiling)} ceiling${exposure.over > 0 ? `: over by ${usd(exposure.over)}. Cutting exposure is yours` : ""}.`
          : undefined,
      mine: exposure.over > 0,
    },
    {
      id: "ladder",
      text: "Run the cash-in ladder on every hedge owned.",
      now: lots.length === 0 ? "No hedges on." : `${lots.length} hedge${lots.length === 1 ? "" : "s"}: ${toSell} to sell, ${toRoll} to roll.${toSell + toRoll > 0 ? " Placing those orders is yours." : ""}`,
      mine: toSell + toRoll > 0,
    },
    {
      id: "spend",
      text: "Check this quarter's spending against the dollar table and the yearly cap.",
      now: budget ? `${usd(budget.spentQuarter)} of ${usd(budget.quarterHi)} this quarter; ${usd(budget.spentYear)} of ${usd(budget.yearlyCap)} this year.` : undefined,
    },
    {
      id: "buy",
      text: "If the setting allows new buying, price the standard hedge. If it is under the skip line, buy half, and the other half 2–3 days later.",
      now: !budget
        ? undefined
        : budget.room <= 0
          ? `Priced. Nothing to buy: ${budget.limitedBy ?? "no room left"}.`
          : jumped
            ? "Priced. Nothing is bought on a day VIX or VXN jumps more than 15%."
            : buyNow
              ? `Priced, and a hedge is under its skip line with up to ${usd(budget.clip)} for this piece. Placing the order is yours.`
              : heldBack
                ? `Priced. The last piece went in ${heldBack.last === reading.day ? "today" : `on ${day(heldBack.last)}`}, so the next one waits until ${day(heldBack.next)}.`
                : `Priced. Up to ${usd(budget.clip)} for this piece, and nothing is under its skip line today.`,
      mine: buyNow,
    },
    {
      id: "log",
      text: "One line in the log: setting, spend, what was bought, what was sold, hedge profit or loss, drawdown.",
      now: line ? "Written for today. The note for what you bought or sold is yours, under Daily log." : undefined,
    },
  ];

  return (
    <main className="px-4">
      <ShowAmounts>
        <PageHeader
          title="Hedge Desk"
          subtitle={
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <AccountSwitcher accounts={snap.accounts} selectedId={id} />
              <span>· {live ? `dial at ${SETTING_LABEL[live]}` : "no reading"}</span>
              <DataRefresh status={feed} />
              {sensaLost === "login" && <FeedBadge kind="login" href="/settings" label="Sensa login needed" title="Sensa Market refused the saved sign-in. Tap to reconnect in Settings." />}
              {sensaLost === "failed" && <FeedBadge kind="failed" href="/settings" label="Sensa fetch failed" title={sensaStatus?.lastError ?? "The last fetch from Sensa Market failed."} />}
            </span>
          }
          right={
            setting ? (
              <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold uppercase tracking-wide ring-1 ring-inset ${SETTING_TONE[setting].chip}`}>{SETTING_LABEL[setting]}</span>
            ) : undefined
          }
        />

        {/* ---- Controls: refresh, simulate ---- */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <RefreshQuotes sensaConnected={sensaConnected} />
          {dial.gap != null && (
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${dial.techOnly ? "bg-amber-500/15 text-amber-300 ring-amber-500/30" : "bg-surface-2 text-muted ring-border"}`}>
              Tech-only {dial.techOnly ? "on" : "off"} · gap {dial.gap.toFixed(2)}
            </span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted">Simulate:</span>
          <Link
            href={deskHref(tab, null)}
            scroll={false}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${sim == null ? "bg-surface text-text ring-white/60" : "bg-surface-2 text-muted ring-border"}`}
          >
            Live
          </Link>
          {SETTINGS.map((k) => (
            <Link
              key={k}
              href={deskHref(tab, k)}
              scroll={false}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${sim === k ? SETTING_TONE[k].chip : "bg-surface-2 text-muted ring-border"}`}
            >
              {SETTING_LABEL[k]}
            </Link>
          ))}
        </div>
        {sim && (
          <Card className="mt-2 bg-amber-500/5 px-4 py-2.5 text-[12px] leading-relaxed text-amber-200 ring-1 ring-inset ring-amber-500/25">
            Simulating {SETTING_LABEL[sim]}: the budget, what to buy and the exposure ceiling are shown as they would be on that setting. The live reading is{" "}
            {live ? SETTING_LABEL[live] : "not available"}, and the four inputs below are live.
          </Card>
        )}

        {sensaLost && (
          <Link
            href="/settings"
            className={`mt-2 block rounded-2xl px-4 py-2.5 text-[12px] leading-relaxed ring-1 ring-inset ${
              sensaLost === "login" ? "bg-amber-500/10 text-amber-200 ring-amber-500/30" : "bg-rose-500/5 text-rose-200 ring-rose-500/25"
            }`}
          >
            <span className="font-semibold">{sensaLost === "login" ? "Sensa Market needs a new sign-in." : "The last fetch from Sensa Market failed."}</span>{" "}
            {desk.asOf && desk.chainSource === "sensa" ? `Option chains and the VIX curve are frozen at ${stamp(desk.asOf)}. ` : "Option chains and the VIX curve are not updating. "}
            {sensaLost === "login" ? "Reconnect under Settings → Sensa Market connection ›" : `${sensaStatus?.lastError ?? ""} It is retried by itself; check Settings → Sensa Market connection ›`}
          </Link>
        )}

        {/* ---- Tabs ---- */}
        <div className="-mx-4 mt-3 overflow-x-auto px-4">
          <div className="flex w-max gap-1.5 border-b border-border pb-2">
            {TABS.map((t) => (
              <Link
                key={t.key}
                href={deskHref(t.key, sim)}
                scroll={false}
                aria-current={tab === t.key ? "page" : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium ring-1 ring-inset ${
                  tab === t.key ? "bg-surface text-text ring-white/60" : "bg-surface-2 text-muted ring-border"
                }`}
              >
                {t.label}
              </Link>
            ))}
          </div>
        </div>

        {tab === "brief" && (
          <>
        {/* ---- Today's brief ---- */}
        {brief && (
          <Card className="mt-3 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-muted">Today&apos;s brief</div>
                <div className="text-sm font-semibold">{brief.title}</div>
              </div>
              <CopyText text={brief.text} label="Copy brief" />
            </div>
            <p className="mt-2 text-[12px] leading-relaxed">{brief.dial}</p>
            <div className="mt-2 text-[12px] font-semibold">Orders</div>
            <ul className="mt-1 space-y-1.5 text-[12px] leading-relaxed">
              {brief.orders.map((o) => (
                <li key={`${o.verb} ${o.text}`} className="flex gap-2">
                  <span className={`mt-px w-[52px] shrink-0 text-[11px] font-bold ${BRIEF_TONE[o.verb]}`}>{o.verb}</span>
                  <span className="min-w-0">{o.text}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2 space-y-1 border-t border-border pt-2 text-[12px] leading-relaxed">
              {brief.lines.map((l) => (
                <p key={l}>{l}</p>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">{brief.footer}</p>
          </Card>
        )}

        <PositionedCard data={position} />

        {/* ---- The dial ---- */}
        {!setting ? (
          <Card className="mt-3 px-4 py-4 text-[12px] leading-relaxed text-muted">
            No VXN or VIX reading yet, so the dial cannot be set. It reads from the same volatility snapshot as the VIX/VXN page; run the data bridge to refresh it.
          </Card>
        ) : (
          <Card className="mt-3 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted">The hedge dial</div>
                <div className={`text-2xl font-bold leading-tight ${SETTING_TONE[setting].text}`}>{SETTING_LABEL[setting]}</div>
              </div>
              <span className={`mt-1 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${SETTING_TONE[setting].chip}`}>{SETTING_DOES[setting].tag}</span>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-1">
              {SETTINGS.map((k, n) => (
                <div
                  key={k}
                  className={`rounded-lg px-1 py-1.5 text-center text-[10px] font-semibold ring-1 ring-inset ${
                    k === setting ? `${SETTING_TONE[k].box} ${SETTING_TONE[k].text}` : "bg-surface-2 text-muted ring-border"
                  }`}
                >
                  {n + 1} · {SETTING_LABEL[k]}
                </div>
              ))}
            </div>
            <ul className="mt-3 space-y-1 text-[12px] leading-relaxed">
              {SETTING_DOES[setting].lines.map((l) => (
                <li key={l} className="flex gap-2">
                  <span className={`mt-1.5 h-1 w-1 shrink-0 rounded-full ${SETTING_TONE[setting].bar}`} />
                  <span>{l}</span>
                </li>
              ))}
            </ul>

            <div className="mt-3 divide-y divide-border border-t border-border">
              {dial.signals.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-3 py-1.5">
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{s.label}</div>
                    <div className="text-[10px] leading-snug text-muted">{s.sub}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular text-right text-xs font-semibold">{s.reading}</span>
                    {s.setting ? (
                      <span className={`w-[58px] rounded-full px-1.5 py-0.5 text-center text-[10px] font-semibold ring-1 ring-inset ${SETTING_TONE[s.setting].chip}`}>{SETTING_LABEL[s.setting]}</span>
                    ) : (
                      <span className="w-[58px] text-center text-[10px] text-muted">—</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              The dial sits at the highest setting that at least two numbers reach, so one bad reading never moves it. Two against two is a tie, and leaves it at the last logged setting. {`${dial.agree} of ${dial.read} read ${SETTING_LABEL[live ?? setting]} or worse.`}{" "}The playbook sets it on Friday&apos;s close; this is the reading as of the last refresh.
            </p>
            {dial.gap != null && (
              <p className={`mt-1.5 text-[11px] leading-relaxed ${dial.techOnly ? "text-amber-300" : "text-muted"}`}>
                VXN − VIX gap {dial.gap.toFixed(1)}.{" "}
                {dial.techOnly
                  ? "Over 8, so the fear is in tech: insurance goes 60% to QQQ and 40% to SMH, and VIX hedges are left off."
                  : "Not over 8 (4–6 is normal): insurance is split evenly between QQQ and SMH."}
              </p>
            )}
            {curveFrom === "options" && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                The curve uses this month&apos;s and next month&apos;s VIX futures as VIX options price them (Sensa Market), at {vxFront?.toFixed(2)} and {vxNext?.toFixed(2)}.
              </p>
            )}
            {curveFrom === "hand" && manualVx && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                The curve uses the VIX futures entered by hand on {stamp(manualVx.at)}: {manualVx.front.toFixed(2)} and {manualVx.next.toFixed(2)}. A hand entry is used for {MANUAL_VX_DAYS} days; change it under Market data.
              </p>
            )}
            {dial.curveSource === "proxy" && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                VIX futures are not in the data yet, so the curve is read from VIX against 3-month VIX. That stand-in runs steeper than the futures in calm markets.
              </p>
            )}
          </Card>
        )}

        {/* ---- This round ---- */}
        {setting && budget && plan && (
          <>
            <SectionTitle>This round</SectionTitle>
            {jumped && (
              <Card className="mb-2 bg-rose-500/5 px-4 py-3 text-[12px] leading-relaxed text-rose-200 ring-1 ring-inset ring-rose-500/25">
                VIX or VXN is up {desk.volJump!.toFixed(0)}% today. Nothing is bought on a day either jumps more than 15%.
              </Card>
            )}
            <Card className="px-4 py-3">
              <dl className="space-y-1.5 text-[12px]">
                <Row
                  k={`${SETTING_LABEL[setting]} budget, this quarter`}
                  v={
                    <>
                      {usd(budget.quarterLo)}–{usd(budget.quarterHi)}{" "}
                      <span className="text-muted">
                        ({pct(BUDGET[setting].lo, 1)}–{pct(budget.catchUp ? CATCH_UP : BUDGET[setting].hi, 1)})
                      </span>
                    </>
                  }
                />
                {budget.bonus > 0 && <Row k="Half of this quarter's hedge profit, back in" v={<span className="text-emerald-300">+{usd(budget.bonus)}</span>} />}
                <Row k="Hedges have cost this quarter" v={usd(budget.spentQuarter)} />
                <Row
                  k="Room left this quarter"
                  v={<span className={budget.room > 0 ? "text-emerald-300" : "text-amber-300"}>{usd(budget.room)}</span>}
                />
                {budget.room > 0 && <Row k={`One piece (${budget.clips === 1 ? "all at once" : `1 of ${budget.clips}`})`} v={usd(budget.clip)} />}
              </dl>
              {budget.catchUp && (
                <p className="mt-2 text-[11px] leading-relaxed text-amber-300">
                  Catch-up budget: the dial is at Stressed and the hedges owned are worth less than 1% of the account, so this quarter may spend up to {pct(CATCH_UP)} instead of {pct(BUDGET.stressed.hi)}.
                </p>
              )}
              {budget.limitedBy && (
                <p className="mt-2 text-[11px] leading-relaxed text-amber-300">
                  {budget.room > 0 ? "Held down by " : "Nothing to buy: "}
                  {budget.limitedBy}.
                </p>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">How it is spent: {CLIPS[setting].how}.</p>

              <div className="mt-3 space-y-2 border-t border-border pt-3">
                <Meter label="Hedging has cost this year" used={budget.spentYear} cap={budget.yearlyCap} note={`${pct(YEARLY_CAP)} of the account, a hard stop until January`} />
                <Meter label="Premium at risk in the hedge book" used={budget.bookCost} cap={budget.bookCap} note={`${pct(BOOK_CAP)} of the account at any time`} />
              </div>
              {closedCounted.length > 0 && (
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  The budget and the yearly cap count what hedging has cost, not the premium that passed through: {usd(spend.paidYear)} went into the hedges on this year&apos;s count, carried-over ones included, and{" "}
                  {usd(spend.backYear)} came back from the ones closed. A hedge still open counts at what was paid, since all of it is at risk; the closed ones count at
                  what they lost between them. The {closedCounted.length} closed trade{closedCounted.length === 1 ? "" : "s"} counted {closedCounted.length === 1 ? "is" : "are"} listed under{" "}
                  <Link href={deskHref("hedges", sim)} scroll={false} className="underline">
                    Open hedges
                  </Link>
                  .
                </p>
              )}
              {spend.realizedYear !== 0 && (
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  Hedges closed this year: <span className={spend.realizedYear > 0 ? "text-emerald-300" : "text-rose-300"}>{signed(spend.realizedYear)}</span>.
                  {spend.realizedYear > 0 ? " Half of every win funds the next round in the quarter it is cashed in; the other half stays in cash." : ""}
                </p>
              )}
              {spend.undated > 0 && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  {spend.undated} open hedge{spend.undated === 1 ? " has" : "s have"} no open date in the data; counted in this year&apos;s spend, not this quarter&apos;s.
                </p>
              )}
            </Card>

            <div className="mt-2 space-y-2">
              {plan.lines.map((l) => (
                <PlanCard key={l.key} line={l} spot={l.sym === "VIX" ? null : desk.spots[l.sym]} canBuy={budget.room > 0 && !jumped} wait={waits[l.sym] ?? null} today={reading.day} />
              ))}
            </div>
            <Card className="mt-2 px-4 py-3">
              <ul className="space-y-1.5 text-[11px] leading-relaxed text-muted">
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
                  <span>
                    Split by dollars: {pct(1 - plan.smhShare)} QQQ, {pct(plan.smhShare)} SMH. The crash hedge comes out of the same budget, not on top of it.
                  </span>
                </li>
                {plan.notes.map((n) => (
                  <li key={n} className="flex gap-2">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
                    <span>{n}</span>
                  </li>
                ))}
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
                  <span>
                    {desk.asOf
                      ? `Contracts are priced from ${desk.chainSource === "example" ? "worked-out example" : desk.chainSource === "sensa" ? "Sensa Market's" : "the Schwab bridge's"} QQQ and SMH chains as of ${stamp(desk.asOf)}, at the mid plus a third of the bid-ask spread. Check the live quote before placing anything.`
                      : "No QQQ and SMH put chains are in the data yet, so strikes and skip lines are worked from the fund prices alone. Compare the skip line with your broker's quote, or connect Sensa Market in Settings to have contracts priced here."}
                  </span>
                </li>
              </ul>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                <SensaTickerLinks symbol="QQQ" pages={["chains", "open-interest"]} label="QQQ" />
                <SensaTickerLinks symbol="SMH" pages={["chains", "open-interest"]} label="SMH" />
              </div>
            </Card>
          </>
        )}

          </>
        )}

        {tab === "hedges" && (
          <>
        {/* ---- How much is hedged ---- */}
        <SectionTitle>How much is hedged</SectionTitle>
        <Card className="px-4 py-3">
          <div className="flex items-baseline justify-between gap-3">
            <div className={`text-2xl font-bold leading-tight ${cover.count === 0 ? "text-amber-300" : ""}`}>{cover.count === 0 ? "Nothing" : cover.paidPct != null ? pct(cover.paidPct, 2) : "—"}</div>
            <div className="text-right text-[11px] text-muted">
              {cover.count === 0 ? "no hedges are on" : "of the account is in hedge premium"}
              {setting ? (
                <>
                  <br />
                  {SETTING_LABEL[setting]} budgets {pct(BUDGET[setting].lo, 1)}–{pct(budget?.catchUp ? CATCH_UP : BUDGET[setting].hi, 1)} a quarter
                </>
              ) : null}
            </div>
          </div>
          <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-[12px]">
            <Row k="Hedges on" v={cover.count === 0 ? "none" : `${cover.count} · paid ${usd(cover.paid)} · worth ${usd(cover.value)}`} />
            <Row k="What the playbook hedges: shares and sold puts" v={`${usd(cover.protects)} · ${share(cover.protects)}`} />
            <Row
              k="Most the spreads can pay"
              v={cover.capped > 0 ? `${usd(cover.capped)}${cover.protects > 0 ? ` · ${pct(cover.capped / cover.protects, 1)} of that` : ""}` : "—"}
            />
            {cover.openEnded > 0 && <Row k="Plain puts and VIX calls" v={`${cover.openEnded}, with no cap on what they pay`} />}
            <Row
              k="QQQ put spreads for the sold puts"
              v={<span className={exposure.spreadsHeld < exposure.spreadsNeeded ? "text-amber-300" : ""}>{exposure.spreadsHeld} on · {exposure.spreadsNeeded} called for</span>}
            />
            <Row
              k={`Protected in a ${pct(CRASH_FALL)} fall, with VIX at ${CRASH_VIX}`}
              v={cover.protectedPct != null ? `${pct(cover.protectedPct)} · pays ${usd(cover.crashPays)} of a ${usd(cover.crashLoss)} loss` : "—"}
            />
            {cover.drop > 0 && <Row k={`Drop from the high (${usd(cover.drop)}) the hedges have made back`} v={cover.dropCovered != null ? pct(cover.dropCovered, 1) : "—"} />}
          </dl>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            The playbook has no single &quot;percent hedged&quot;. It sizes insurance by what it costs as a share of the account, checks one QQQ put spread for every $45,000 of
            sold-put exposure, and leaves the LEAPS unhedged because they shrink their own risk as the market falls. &quot;Most the spreads can pay&quot; is every spread at
            its full width: a ceiling, not a forecast. &quot;Protected&quot; is the figure on the Home screen: what every hedge would be worth at expiry after that fall, as a share
            of what real exposure would lose in it. It leaves out the extra a hedge is worth while fear is high, so it reads low. It is an estimate, not a guarantee.
          </p>
        </Card>

        {/* ---- Hedges owned ---- */}
        <SectionTitle>Hedges you own</SectionTitle>
        {flags.map((f) => (
          <Card key={f} className="mb-2 bg-emerald-500/5 px-4 py-3 text-[12px] leading-relaxed text-emerald-200 ring-1 ring-inset ring-emerald-500/25">
            {f}
          </Card>
        ))}
        {lots.length === 0 ? (
          <Card className="px-4 py-4 text-[12px] leading-relaxed text-muted">
            No index puts, put spreads or VIX call spreads in this account.
            {setting === "stressed" || setting === "crisis" ? " The Stressed budget assumes hedges bought in Calm are already on; with none, the catch-up budget is what applies." : " Calm and Uneasy are when the playbook buys them."}
          </Card>
        ) : (
          <Card className="divide-y divide-border">
            {lots.map((l) => (
              <LotRow key={l.id} lot={l} roll={reading.rolls[l.id] ? rollWords(l, reading.rolls[l.id]) : null} />
            ))}
            {budget && (
              <div className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-[11px] text-muted">
                <span>Whole book</span>
                <span className="tabular text-right">
                  paid {usd(budget.bookCost)} · worth {usd(budget.bookValue)} · <span className={budget.bookValue >= budget.bookCost ? "text-emerald-300" : "text-rose-300"}>{signed(budget.bookValue - budget.bookCost)}</span>
                </span>
              </div>
            )}
          </Card>
        )}
        <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
          Counted as hedges: puts and bought put spreads on QQQ, SMH and the other index funds, and calls or call spreads on VIX. Each row shows the first exit rule that applies today. The ladder is cumulative, and the page cannot see what has already been sold from a lot.
        </p>

        {spend.closed.length > 0 && (
          <>
            <SectionTitle>Closed this year</SectionTitle>
            <Card className="divide-y divide-border">
              {spend.closed.map((h) => (
                <div key={h.id} className={`px-4 py-2.5 ${h.counted ? "" : "opacity-60"}`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0 text-sm font-semibold">
                      {h.label} <span className="font-normal text-muted">×{h.qty}</span>
                    </div>
                    <span className={`tabular shrink-0 text-xs font-semibold ${h.pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{signed(h.pnl)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-3">
                    <div className="tabular text-[11px] text-muted">
                      {day(h.openedAt ?? "")} to {day(h.closedAt ?? "")} · paid {usd(h.paid)} · back {usd(h.back)}
                      {h.counted ? "" : " · not counted"}
                    </div>
                    {!example && <HedgeCountToggle account={id} id={h.id} counted={h.counted} />}
                  </div>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-[11px] text-muted">
                <span>Counted as hedges</span>
                <span className="tabular text-right">
                  {closedCounted.length} of {spend.closed.length} · paid {usd(closedCounted.reduce((s, h) => s + h.paid, 0))} · back {usd(closedCounted.reduce((s, h) => s + h.back, 0))} · net{" "}
                  {signed(closedCounted.reduce((s, h) => s + h.pnl, 0))}
                </span>
              </div>
              <dl className="space-y-1 px-4 py-2.5 text-[12px]">
                <Row k="Profits taken this year" v={<span className="text-emerald-300">{signed(won)}</span>} />
                <Row k="Losses taken this year" v={<span className="text-rose-300">{lost < 0 ? signed(lost) : usd(0)}</span>} />
                <Row k="Hedging after sales" v={<span className={won + lost >= 0 ? "text-emerald-300" : "text-rose-300"}>{signed(won + lost)}</span>} />
              </dl>
            </Card>
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
              These are picked out by what they are, not by why they were bought: a bearish trade on an index fund looks the same as a hedge. The ones counted go
              against the quarter&apos;s budget and the yearly cap at what they lost between them: premium paid less what came back, winners netted against losers. Mark a
              trade &quot;Not a hedge&quot; and it stops counting either way.
            </p>
          </>
        )}

          </>
        )}

        {tab === "brief" && (
          <>
        {/* ---- Real exposure ---- */}
        <SectionTitle>Real exposure against the ceiling</SectionTitle>
        <Card className="px-4 py-3">
          <div className="flex items-center gap-4">
            <Donut
              slices={exposureParts.filter((s) => s.value > 0)}
              size={132}
              thickness={18}
              centerTop={<span className={exposure.over > 0 ? "text-rose-300" : ""}>{exposure.pct != null ? pct(exposure.pct, 1) : "—"}</span>}
              centerBottom={exposure.addOn !== 0 ? "with leverage" : "of the account"}
            />
            <dl className="min-w-0 flex-1 space-y-1.5 text-[11px]">
              {exposureParts
                .filter((s) => s.value !== 0)
                .map((s) => (
                  <div key={s.label} className="flex items-baseline justify-between gap-2">
                    <dt className="flex min-w-0 items-center gap-1.5 text-muted">
                      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: s.color }} />
                      <span className="truncate">
                        {s.label}
                        {s.note ? ` (${s.note})` : ""}
                      </span>
                    </dt>
                    <dd className="tabular shrink-0 text-right font-medium">
                      {usd(s.value)} <span className="text-muted">· {share(s.value)}</span>
                    </dd>
                  </div>
                ))}
            </dl>
          </div>
          <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-[12px]">
            <Row
              k="Plain total"
              v={
                <>
                  {usd(exposure.plainTotal)} <span className="text-muted">· {exposure.plainPct != null ? pct(exposure.plainPct, 1) : "—"}</span>
                </>
              }
            />
            {exposure.addOn !== 0 && (
              <Row
                k="Counting leveraged funds at their leverage"
                v={
                  <span className="font-semibold">
                    {usd(exposure.total)} <span className="font-normal text-muted">· {exposure.pct != null ? pct(exposure.pct, 1) : "—"}</span>
                  </span>
                }
              />
            )}
            {exposure.ceiling != null && (
              <Row
                k={`Ceiling${sim ? ` (simulating ${SETTING_LABEL[sim]})` : setting ? ` (${SETTING_LABEL[setting]})` : ""}`}
                v={
                  <>
                    {usd(exposure.ceiling * total)} <span className="text-muted">({pct(exposure.ceiling)})</span>
                  </>
                }
              />
            )}
            {exposure.ceiling != null && (
              <Row
                k={exposure.over > 0 ? "Over the ceiling by" : "Under the ceiling by"}
                v={<span className={exposure.over > 0 ? "text-rose-300" : "text-emerald-300"}>{usd(exposure.over > 0 ? exposure.over : exposure.ceiling * total - exposure.total)}</span>}
              />
            )}
          </dl>
          {exposure.over > 0 && <p className="mt-2 text-[12px] font-medium text-rose-300">Over the ceiling: no new long exposure.</p>}
          {bigNames.length > 0 && (
            <p className="mt-2 text-[11px] leading-relaxed text-amber-300">
              Over {pct(POSITION_FLAG)} of the account in one name: {bigNames.map(([sym, v]) => `${sym} ${share(v)}`).join(", ")}.
            </p>
          )}
          <p className="mt-3 border-t border-border pt-2 text-[11px] leading-relaxed text-muted">
            The sold puts act like {usd(exposure.soldPuts)} of stock. At one QQQ put spread for every full $45,000, that calls for {exposure.spreadsNeeded} QQQ put spread{exposure.spreadsNeeded === 1 ? "" : "s"}; {exposure.spreadsHeld} {exposure.spreadsHeld === 1 ? "is" : "are"} on{exposure.spreadsOther > 0 ? `, plus ${exposure.spreadsOther} on other funds` : ""}.
          </p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            A sold put counts at its delta (30% of the stock when the data has none) and a LEAPS call at its delta (75% without one). The hedges themselves are not netted off, and crypto is left out.
            {exposure.leveraged.length > 0 ? ` Counted at their leverage: ${exposure.leveraged.map((l) => `${l.sym} ${l.x}×`).join(", ")}.` : ""}
          </p>
        </Card>

        {/* ---- The daily routine ---- */}
        <SectionTitle>The daily routine</SectionTitle>
        <Card className="px-4 py-3">
          <div className="mb-2 flex items-start justify-between gap-3">
            <p className="text-[11px] leading-relaxed text-muted">
              {example
                ? `On a real account this runs by itself three times each weekday: ${RUN_TIMES}.`
                : daily?.autoAt
                  ? `Last ran by itself ${stamp(daily.autoAt)}${daily.autoRun ? ` (the ${daily.autoRun} run)` : ""}. Refreshed just now, when this page opened.`
                  : `Runs by itself three times each weekday: ${RUN_TIMES}. It has not run yet on this install; this is the reading from just now.`}
            </p>
            {!example && <RunRoutineNow />}
          </div>
          {live && !sim && (
            <div className={`mb-2 rounded-lg px-3 py-2 text-[12px] leading-relaxed ring-1 ring-inset ${needs.length ? "bg-amber-500/5 ring-amber-500/25" : "bg-emerald-500/5 ring-emerald-500/25"}`}>
              {needs.length === 0 ? (
                <span className="text-emerald-200">Nothing needs you today.</span>
              ) : (
                <>
                  <div className="font-semibold text-amber-200">Needs you</div>
                  <ul className="mt-1 space-y-1">
                    {needs.map((n) => (
                      <li key={n} className="flex gap-2">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-300" />
                        <span>{n}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          <HedgeChecklist steps={routine} ready={live != null} />
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            The playbook runs this after Friday&apos;s close, with an extra look any day VIX or VXN jumps more than 15%. Here it runs three times every
            weekday for each account ({RUN_TIMES}), and again whenever this page is opened. It works the numbers, runs the ladder, prices the hedge
            and writes the log line. It never places an order: buying, selling and cutting exposure stay with you.
          </p>
        </Card>

          </>
        )}

        {/* ---- Positions & account ---- */}
        {tab === "positions" && (
          <>
            <SectionTitle>Account</SectionTitle>
            <Card className="px-4 py-3">
              <dl className="space-y-1.5 text-[12px]">
                <Row k="Account value" v={usd(total)} />
                <Row k={manualHigh != null ? "High-water mark, set by hand" : "High-water mark, from the recorded history"} v={usd(high)} />
                {manualHigh != null && <Row k="Best value in the recorded history" v={usd(recordedHigh)} />}
                <Row
                  k="Drawdown"
                  v={drawdown != null ? <span className={drawdown >= 0.1 ? "text-rose-300" : drawdown >= 0.05 ? "text-amber-300" : ""}>{pct(drawdown, 1)}</span> : "—"}
                />
              </dl>
              {example ? (
                <p className="mt-3 border-t border-border pt-3 text-[11px] leading-relaxed text-muted">The high-water mark can be set by hand on a real account.</p>
              ) : (
                <div className="mt-3 border-t border-border pt-3">
                  <HighWaterForm account={id} manual={manualHigh} recorded={recordedHigh} />
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    The drawdown is one of the dial&apos;s four inputs. By default the mark is the best value in the history the bridge has recorded, which starts the day it was installed. If the account peaked before that, enter the true peak here. A new high above your figure still counts.
                  </p>
                </div>
              )}
            </Card>

            <SectionTitle>What makes up the exposure</SectionTitle>
            {exposure.items.length === 0 ? (
              <Card className="px-4 py-4 text-[12px] text-muted">No shares, LEAPS calls or sold puts in this account.</Card>
            ) : (
              <Card className="divide-y divide-border">
                {exposure.items.slice(0, 30).map((it) => (
                  <div key={`${it.sym}|${it.kind}`} className="flex items-baseline justify-between gap-3 px-4 py-2 text-[12px]">
                    <span className="min-w-0">
                      <span className="font-semibold" data-ticker={it.sym}>
                        {it.sym}
                      </span>{" "}
                      <span className="text-muted">
                        {it.kind}
                        {it.x !== 1 ? `, counted ${it.x}×` : ""}
                      </span>
                    </span>
                    <span className="tabular shrink-0 text-right">
                      {usd(it.equiv)} <span className="text-muted">· {share(it.equiv)}</span>
                    </span>
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-[12px] font-semibold">
                  <span>Total, as stock</span>
                  <span className="tabular">
                    {usd(exposure.total)} <span className="font-normal text-muted">· {exposure.pct != null ? pct(exposure.pct, 1) : "—"}</span>
                  </span>
                </div>
              </Card>
            )}
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
              Dollars of stock each line behaves like: shares at the latest price, LEAPS calls and sold puts at their delta. Call spreads, put spreads, covered calls and the hedges themselves are not counted.
              {exposure.items.length > 30 ? ` The ${exposure.items.length - 30} smallest lines are left off the list but are in the total.` : ""}
            </p>
          </>
        )}

        {/* ---- Market data ---- */}
        {tab === "market" && (
          <>
            <SectionTitle>Market data and quotes</SectionTitle>
            <Card className="px-4 py-3">
              <dl className="space-y-1.5 text-[12px]">
                <Row k="VXN" v={vxn != null ? vxn.toFixed(2) : "—"} />
                <Row k="VIX" v={vix != null ? vix.toFixed(2) : "—"} />
                <Row k="VXN − VIX gap" v={dial.gap != null ? <span className={dial.techOnly ? "text-amber-300" : ""}>{dial.gap.toFixed(2)}</span> : "—"} />
                <Row k="3-month VIX" v={vix3m != null ? vix3m.toFixed(2) : "—"} />
                <Row k="VIX futures, this month" v={vxFront != null ? vxFront.toFixed(2) : "—"} />
                <Row k="VIX futures, next month" v={vxNext != null ? vxNext.toFixed(2) : "—"} />
                <Row
                  k="Futures source"
                  v={
                    curveFrom === "hand"
                      ? "entered by hand"
                      : curveFrom === "futures"
                        ? "Schwab quotes"
                        : curveFrom === "options"
                          ? "implied by VIX options (Sensa Market)"
                          : "none; VIX against 3-month VIX stands in"
                  }
                />
                <Row k="Curve reads" v={dial.signals[2].reading} />
                <Row k="QQQ" v={desk.spots.QQQ != null ? price(desk.spots.QQQ) : "—"} />
                <Row k="SMH" v={desk.spots.SMH != null ? price(desk.spots.SMH) : "—"} />
                <Row
                  k="Fund prices from"
                  v={desk.spotSource === "bridge" ? "the Schwab bridge" : desk.spotSource === "sensa" ? "Sensa Market" : desk.spotSource === "yahoo" ? "Yahoo Finance" : desk.spotSource === "example" ? "the example data" : "—"}
                />
                <Row k="Put chains" v={desk.asOf ? `${desk.chainSource === "example" ? "Example chains, worked out not quoted" : desk.chainSource === "sensa" ? "Sensa Market" : "Schwab bridge"}, ${stamp(desk.asOf)}` : "none yet"} />
                <Row k="Largest rise in VIX or VXN today" v={desk.volJump != null ? <span className={jumped ? "text-rose-300" : ""}>{desk.volJump.toFixed(1)}%</span> : "—"} />
                <Row
                  k="Sensa Market"
                  v={
                    sensaConnected ? (
                      "connected"
                    ) : (
                      <Link href="/settings" className="text-emerald-300 underline">
                        connect in Settings
                      </Link>
                    )
                  }
                />
              </dl>
              <p className="mt-3 border-t border-border pt-2 text-[11px] leading-relaxed text-muted">
                VIX and 3-month VIX come from the volatility snapshot the bridge refreshes. VXN is read live from Sensa Market when it is connected; without it the bridge carries the last close. Refresh quotes at the top re-reads everything, and with Sensa Market connected it fetches fresh chains first.
              </p>
            </Card>

            <SectionTitle>VIX futures by hand</SectionTitle>
            <Card className="px-4 py-3">
              {example ? (
                <p className="text-[11px] leading-relaxed text-muted">VIX futures can be entered by hand on a real account.</p>
              ) : (
                <>
                  <VixFuturesForm front={manualVx ? manualVx.front : null} next={manualVx ? manualVx.next : null} />
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    The curve is one of the dial&apos;s four inputs. If you have this month&apos;s and next month&apos;s VIX futures prices from your broker, enter them here and they are used ahead of every other source for {MANUAL_VX_DAYS} days.
                    {manualVx ? ` Entered ${stamp(manualVx.at)}.` : ""}
                  </p>
                </>
              )}
            </Card>

            <Card className="mt-2 px-4 py-3">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                <SensaTickerLinks symbol="QQQ" pages={["chains", "open-interest", "greeks"]} label="QQQ" />
                <SensaTickerLinks symbol="SMH" pages={["chains", "open-interest", "greeks"]} label="SMH" />
                <SensaTickerLinks symbol="VIX" pages={["overview", "chains"]} label="VIX" />
              </div>
            </Card>
          </>
        )}

        {/* ---- Daily log ---- */}
        {tab === "log" && (
          <>
            <SectionTitle>Daily log</SectionTitle>
            {log.length === 0 ? (
              <Card className="px-4 py-4 text-[12px] leading-relaxed text-muted">
                {example ? "The log is kept on a real account." : "No lines yet. One is written by each weekday's scheduled runs, and whenever the Hedge Desk is opened with a live reading."}
              </Card>
            ) : (
              <Card className="divide-y divide-border">
                {log.map((l) => {
                  const was = SETTINGS.find((s) => s === l.setting) ?? null;
                  return (
                    <div key={l.date} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm font-semibold">
                          {day(l.date)}
                          {l.auto && <span className="ml-2 text-[10px] font-normal text-muted">daily run</span>}
                        </span>
                        {was && <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${SETTING_TONE[was].chip}`}>{SETTING_LABEL[was]}</span>}
                      </div>
                      <div className="tabular mt-1 text-[11px] leading-relaxed text-muted">
                        VXN {l.vxn != null ? l.vxn.toFixed(1) : "—"} · VIX {l.vix != null ? l.vix.toFixed(1) : "—"} · gap {l.gap != null ? l.gap.toFixed(1) : "—"} · curve {l.curve} · drawdown{" "}
                        {l.drawdown != null ? pct(l.drawdown, 1) : "—"}
                      </div>
                      <div className="tabular text-[11px] leading-relaxed text-muted">
                        Account {usd(l.total)} · spent this quarter {usd(l.spentQuarter)} · hedges paid {usd(l.bookCost)}, worth {usd(l.bookValue)} (
                        <span className={l.bookValue >= l.bookCost ? "text-emerald-300" : "text-rose-300"}>{signed(l.bookValue - l.bookCost)}</span>) · exposure{" "}
                        {l.exposure != null ? pct(l.exposure, 1) : "—"}
                        {l.toSell > 0 ? ` · ${l.toSell} to sell` : ""}
                      </div>
                      {example ? l.note ? <p className="mt-1.5 text-[12px] leading-relaxed">{l.note}</p> : null : <LogNote account={id} date={l.date} note={l.note ?? ""} />}
                    </div>
                  );
                })}
              </Card>
            )}
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
              The numbers on each line are written for you: by the three scheduled runs each weekday, and again every time this page is opened, so what stays is the last look of the day. The note is yours, for what was bought and sold. The Combined View&apos;s line is written only when that view is opened.
            </p>
          </>
        )}

        {tab === "rules" && (
          <>
        {/* ---- Reference ---- */}
        <SectionTitle>The playbook</SectionTitle>
        <div className="space-y-2">
          <Ref title="The four settings">
            <div className="grid grid-cols-[1fr_repeat(4,minmax(0,1fr))] gap-1 text-[10px] leading-snug">
              <div />
              {SETTINGS.map((k) => (
                <div key={k} className={`rounded px-1 py-1 text-center font-semibold ${SETTING_TONE[k].text}`}>
                  {SETTING_LABEL[k]}
                </div>
              ))}
              {dial.signals.map((s) => (
                <div key={s.key} className="contents">
                  <div className="py-1 font-medium text-text">{s.label}</div>
                  {SETTINGS.map((k) => (
                    <div key={k} className={`rounded px-1 py-1 text-center ${s.setting === k ? `ring-1 ring-inset ${SETTING_TONE[k].box} ${SETTING_TONE[k].text}` : "bg-surface-2"}`}>
                      {s.bands[k]}
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <p className="mt-2">
              The VXN lines are the cash-allocation sheet&apos;s own, with one exception: Calm runs up to 22, not 19, because VXN can sit above 19 even at a record high and a 19 line would never let the Calm buying start.
            </p>
            <div className="mt-2 space-y-1.5">
              {SETTINGS.map((k) => (
                <div key={k}>
                  <span className={`font-semibold ${SETTING_TONE[k].text}`}>{SETTING_LABEL[k]}.</span> {SETTING_DOES[k].lines.join(". ")}.
                </div>
              ))}
            </div>
          </Ref>

          <Ref title="How much we spend">
            <p>
              About 5% of the account a year, spent in quarterly pieces that are larger when insurance is cheap and smaller when it is expensive. In a normal year part of that comes back from hedges that are cashed in.
            </p>
            <div className="mt-2 divide-y divide-border">
              {SETTINGS.map((k) => (
                <div key={k} className="py-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={`font-semibold ${SETTING_TONE[k].text}`}>{SETTING_LABEL[k]}</span>
                    <span className="tabular text-text">
                      {usd(BUDGET[k].lo * total)}–{usd(BUDGET[k].hi * total)} a quarter{k === "stressed" ? `, up to ${usd(CATCH_UP * total)} as catch-up` : ""}
                    </span>
                  </div>
                  <div className="text-[11px]">Per $100,000 that buys roughly: {BUYS_PER_100K[k]}.</div>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <span className="font-semibold text-text">Yearly cap</span>
                <span className="tabular text-text">{usd(YEARLY_CAP * total)}</span>
              </div>
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>The yearly cap is a hard stop. When it is spent there is no more buying until January. A hedge still open then carries into the new year at its cost.</li>
              <li>Spend most when it is cheap. The same 90-day put costs nearly twice as much in Stressed as in Calm.</li>
              <li>Every position is a bought put or a spread, so the most the hedge book can lose is the premium paid, and that is kept to 3% of the account.</li>
              <li>Half of every win goes back into the next round. Half goes to cash.</li>
              <li>Never chase. If the standard hedge costs more than its skip line, the round is skipped.</li>
              <li>Catch-up: in Stressed with hedges worth under 1% of the account, the quarter may spend up to 2%. The yearly cap and the 3% limit still apply.</li>
            </ul>
          </Ref>

          <Ref title="What we buy in each setting">
            <div className="space-y-3">
              {WHAT_WE_BUY.map((w) => (
                <div key={w.setting}>
                  <div className={`font-semibold ${SETTING_TONE[w.setting].text}`}>{SETTING_LABEL[w.setting]}</div>
                  <dl className="mt-1 space-y-1">
                    <Def k="Main hedge" v={w.main} />
                    <Def k="Crash hedge" v={w.crash} />
                    <Def k="Skip it if" v={w.skip} />
                    <Def k="When" v={w.when} />
                  </dl>
                </div>
              ))}
            </div>
            <p className="mt-3">
              The crash layer is deliberately simple: far puts bought in Calm while they are cheap, rolled each quarter and never fully sold. No ratio trades, and nothing that can lose more than it costs.
            </p>
          </Ref>

          <Ref title="Exits and the numbers the desk runs on">
            <dl className="space-y-2">
              {DESK_NUMBERS.map(([k, v]) => (
                <Def key={k} k={k} v={v} />
              ))}
            </dl>
            <p className="mt-3">
              The fast hedges (far puts and VIX spreads) are sold first, because their value melts once fear fades. Put spreads can be held longer, because they keep their value if the market keeps grinding down. A hedge is sold when the hedge is up, not when the stock is down.
            </p>
          </Ref>

          <Ref title="How it fits with the wheel">
            <p>The cash sheet says to deploy cash as fear rises. The hedges are what make that safe, and the two meet at one number: how exposed the account really is.</p>
            <div className="mt-2 divide-y divide-border">
              {VXN_ZONES.map((z) => (
                <div key={z.range} className={`py-1.5 ${zone === z ? "rounded bg-surface-2 px-2" : ""}`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold text-text">
                      VXN {z.range.toLowerCase()} · {z.name}
                    </span>
                    <span className="shrink-0">
                      <span className={`font-semibold ${SETTING_TONE[z.setting].text}`}>{SETTING_LABEL[z.setting]}</span>
                    </span>
                  </div>
                  <div className="text-[11px]">Cash sheet: {z.cash}.</div>
                  <div className="text-[11px]">Hedge book: {z.doing}.</div>
                </div>
              ))}
            </div>
            <p className="mt-2">
              Ceiling on real exposure, by the dial: {SETTINGS.map((k) => `${SETTING_LABEL[k]} ${pct(CEILING[k])}`).join(", ")}.
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {WHEEL_RULES.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Ref>

          <Ref title="What can go wrong">
            <p>Insurance loses a little most years and earns it back in a few weeks. These are the ways even those weeks can disappoint.</p>
            <div className="mt-2 space-y-2">
              {GO_WRONG.map(([what, looks, fix]) => (
                <div key={what}>
                  <div className="font-semibold text-text">{what}</div>
                  <div>{looks}</div>
                  <div className="text-emerald-200/80">{fix}</div>
                </div>
              ))}
            </div>
            <p className="mt-3">The playbook never sells good stocks at a loss, never sells insurance for income in a way that adds risk in a crash, and never buys a structure that can lose more than it costs.</p>
          </Ref>

          <Ref title="Words used here">
            <dl className="space-y-1.5">
              {WORDS.map(([k, v]) => (
                <Def key={k} k={k} v={v} />
              ))}
            </dl>
          </Ref>
        </div>

          </>
        )}

        <p className="mt-4 px-1 text-[11px] leading-relaxed text-muted">
          Rules from the client playbook &ldquo;How We Protect the Portfolio&rdquo; (Nov 10, 2026) and its author&apos;s Hedge Desk rules of Dec 30, 2026, adapted from Hari P. Krishnan&apos;s The Second Leg Down. Not investment advice. Prices here are estimates until your broker quotes them, and this page places no trades.
        </p>
      </ShowAmounts>
    </main>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="tabular shrink-0 text-right font-medium">{v}</dd>
    </div>
  );
}

function Def({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="font-medium text-text">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function Ref({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-2xl border border-border bg-surface">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">{title}</summary>
      <div className="border-t border-border px-4 py-3 text-[12px] leading-relaxed text-muted">{children}</div>
    </details>
  );
}

function Meter({ label, used, cap, note }: { label: string; used: number; cap: number; note: string }) {
  const share = cap > 0 ? used / cap : 0;
  const tone = share >= 1 ? "bg-rose-400" : share >= 0.8 ? "bg-amber-400" : "bg-emerald-400";
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-[11px]">
        <span className="text-muted">{label}</span>
        <span className="tabular">
          {usd(used)} <span className="text-muted">of {usd(cap)}</span>
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full ${tone}`} style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} />
      </div>
      <div className="mt-0.5 text-[10px] text-muted">{note}</div>
    </div>
  );
}

function PlanCard({ line, spot, canBuy, wait, today }: { line: PlanLine; spot: number | null; canBuy: boolean; wait: ClipWait | null; today: string }) {
  const q = line.quote;
  const layer = line.layer === "main" ? "Main hedge" : line.layer === "crash" ? "Crash hedge" : "Floor";
  return (
    <Card className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold">{line.title}</div>
          <div className="text-[11px] leading-snug text-muted">{line.shape}</div>
        </div>
        <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted ring-1 ring-inset ring-border">{layer}</span>
      </div>
      <dl className="mt-2 space-y-1 text-[12px]">
        {line.strikes && <Row k={`Strikes${spot != null ? ` (${line.sym} at ${price(spot)})` : ""}`} v={line.strikes} />}
        <Row
          k="Skip it if it costs"
          v={
            <>
              {line.skip}
              {line.maxPrice != null && line.sym !== "VIX" && <span className="text-muted"> ({price(line.maxPrice)} a share)</span>}
            </>
          }
        />
        {line.budget != null && line.budget > 0 && <Row k="Aimed at this line" v={usd(line.budget)} />}
        {!q && line.budget != null && line.budget > 0 && line.contractsAtMax != null && (
          <Row k="Contracts at the skip line" v={line.contractsAtMax >= 1 ? `at least ${line.contractsAtMax}` : "under one: this piece is too small"} />
        )}
      </dl>
      {q && (
        <div className={`mt-2 rounded-lg px-3 py-2 text-[12px] leading-relaxed ring-1 ring-inset ${q.ok ? "bg-emerald-500/5 ring-emerald-500/25" : "bg-amber-500/5 ring-amber-500/25"}`}>
          <div className="font-medium">
            {day(q.exp)} · {q.longStrike}
            {q.shortStrike != null ? `/${q.shortStrike}` : ""} {q.shortStrike != null ? "put spread" : "put"} · {q.dte} days
          </div>
          <div className="text-muted">
            Limit {price(q.price)} a share.{" "}
            {!q.ok ? (
              <>
                <span className="font-medium text-amber-300">Over the skip line: skip it this round.</span>
                {canBuy && (
                  <span>
                    {" "}
                    {q.contracts >= 1
                      ? `At this price the piece would buy ${q.contracts} contract${q.contracts === 1 ? "" : "s"} for ${usd(q.cost)}.`
                      : `One contract (${usd(q.price * 100)}) is more than this piece.`}
                  </span>
                )}
              </>
            ) : !canBuy ? (
              <span>Under the skip line, but nothing is being bought right now.</span>
            ) : wait ? (
              <span>
                Under the skip line, but this fund&apos;s last piece went in {wait.last === today ? "today" : `on ${day(wait.last)}`}. The next one waits until {day(wait.next)}: a round goes in as pieces days apart.
              </span>
            ) : q.contracts >= 1 ? (
              <span className="font-medium text-emerald-300">
                Under the skip line: {q.contracts} contract{q.contracts === 1 ? "" : "s"} for {usd(q.cost)}.
              </span>
            ) : (
              <span>Under the skip line, but one contract ({usd(q.price * 100)}) is more than this piece.</span>
            )}
          </div>
        </div>
      )}
      {line.blocked && <p className="mt-2 text-[11px] leading-relaxed text-amber-300">Not now: {line.blocked}.</p>}
    </Card>
  );
}

function LotRow({ lot, roll }: { lot: HedgeLot; roll: string | null }) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold">
            {lot.label} <span className="font-normal text-muted">×{lot.qty}</span>
          </div>
          <div className="text-[11px] text-muted">
            {day(lot.expiration)} · {lot.dte} day{lot.dte === 1 ? "" : "s"}
            {lot.sold > 0 && ` · ${lot.sold} of the ${lot.qty + lot.sold} bought already sold`}
          </div>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${LADDER_TONE[lot.action.tone]}`}>{lot.action.text}</span>
      </div>
      <div className="tabular mt-1.5 text-[12px]">
        Paid {usd(lot.cost)} · worth {usd(lot.value)}
        {lot.multiple != null && (
          <>
            {" "}
            · <span className={lot.multiple >= 2 ? "font-semibold text-emerald-300" : lot.multiple < 1 ? "text-rose-300" : ""}>{lot.multiple.toFixed(1)}× cost</span>
          </>
        )}
        {lot.widthPct != null && <span className="text-muted"> · {pct(lot.widthPct)} of its width</span>}
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">{lot.action.why}</p>
      {roll && <p className="mt-1 text-[12px] leading-relaxed text-sky-200">{roll}</p>}
    </div>
  );
}
