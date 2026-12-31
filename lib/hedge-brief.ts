// The day's hedge brief: the reading turned into a short order list, in the shape
// the playbook's author sends each morning. One line for the dial and why, then
// what to SELL, ROLL, LEAVE to run out, HOLD and BUY, then exposure and the book.
//
// It is a restatement of the reading (lib/hedge-reading.ts), not a second opinion:
// every order here is a rung the cash-in ladder already put the hedge on, or a
// plan line already priced under its skip line. Nothing is placed.
import type { HedgeReading } from "./hedge-reading";
import { CRASH_FALL, SETTING_LABEL, rollWords, rungDone, rungLeft, type HedgeLot, type HedgeSetting, type RollTarget } from "./hedge-playbook";

export type BriefVerb = "SELL" | "ROLL" | "LEAVE" | "HOLD" | "BUY";
export interface BriefOrder {
  verb: BriefVerb;
  text: string; // the rest of the line, after the verb
}
export interface HedgeBrief {
  title: string;
  dial: string;
  orders: BriefOrder[];
  lines: string[]; // exposure, the hedge book, the spending
  footer: string;
  text: string; // the whole brief as plain text, for copying or sending
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const px = (n: number) => `$${n.toFixed(2)}`;
const pc = (n: number) => `${Math.round(n * 100)}%`;
const strike = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const isSetting = (s: string): s is HedgeSetting => s in SETTING_LABEL;

/** "Fri, Dec 4" */
function dayWeek(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function dayShort(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** "QQQ Jan 15, 2027 610/545 put spreads" */
function what(l: HedgeLot, n: number): string {
  const strikes = l.shortStrike != null ? `${strike(l.longStrike)}/${strike(l.shortStrike)}` : strike(l.longStrike);
  const kind = l.type === "put" ? "put" : l.type === "put-spread" ? "put spread" : l.type === "vix-call-spread" ? "call spread" : "call";
  return `${l.sym} ${dayShort(l.expiration)} ${strikes} ${kind}${n === 1 ? "" : "s"}`;
}

// The share of a lot each sell rung lets go, keyed by the rung's own wording in
// lib/hedge-playbook.ts (ladder). A rung not listed here gets no contract count.
const SELL_SHARE: Record<string, number> = {
  "Sell all of it": 1,
  "Close it now": 1,
  "The last 40% can go": 1,
  "Sell half": 0.5,
  "Sell 30%": 0.3,
  "Sell down to the last 40%": 0.6,
};

function lotOrder(l: HedgeLot, roll: RollTarget | undefined): BriefOrder {
  const each = l.qty > 0 ? l.value / (100 * l.qty) : 0;
  const costEach = l.qty > 0 ? l.cost / (100 * l.qty) : 0;
  const times = l.multiple != null ? `${l.multiple.toFixed(1)}× the ${px(costEach)} cost` : `cost ${px(costEach)}`;
  const { tone, text, why } = l.action;

  if (tone === "sell") {
    const share = SELL_SHARE[text];
    // Counted against the hedge as it was bought, less what has been sold since (rungLeft).
    const n = share == null ? null : rungLeft(l.qty, l.sold, share);
    if (n === 0) {
      return { verb: "HOLD", text: `${l.qty} × ${what(l, l.qty)} at about ${px(each)} (${times}). The "${text}" rung has fired, but ${l.qty === 1 ? "one contract" : `${l.qty} contracts`} cannot be split that finely: selling or holding is your call.` };
    }
    const count = n == null ? `part of ${l.qty} ×` : n === l.qty ? `all ${l.qty} ×` : `${n} of ${l.qty} ×`;
    return { verb: "SELL", text: `${count} ${what(l, n ?? l.qty)} at about ${px(each)}, the mark (${times}). ${why}` };
  }
  if (tone === "roll") return { verb: "ROLL", text: `${l.qty} × ${what(l, l.qty)}, worth about ${px(each)} (${times}). ${why}${roll ? ` ${rollWords(l, roll)}` : ""}` };
  // Near worthless and close to expiry: there is nothing worth selling or rolling, so no order at all.
  if (tone === "expire") return { verb: "LEAVE", text: `${l.qty} × ${what(l, l.qty)} to run out: no order. It is worth about ${px(each)} (${times}). ${why}` };

  // Hold: say where the next line is, in dollars.
  // A long-dated hedge has its own exits, and a rung already sold is not a line any more:
  // both keep the ladder's own words.
  let line = why;
  const vixHedge = l.type === "vix-call" || l.type === "vix-call-spread";
  const halfSold = l.type !== "put" && rungDone(l.qty, l.sold, 0.5);
  const partSold = l.type === "put" && rungDone(l.qty, l.sold, 0.3);
  if (halfSold && l.type === "put-spread" && l.width != null) {
    line = `Half is already sold (${l.sold} of the ${l.qty + l.sold} bought). The line for the rest is ${px(0.8 * l.width)} (80% of its width), or VIX at 40.`;
  } else if (text !== "Hold to expiry" && costEach > 0 && l.layer !== "long" && !halfSold && !partSold) {
    const marks = [`${px(2 * costEach)} (2× cost)`];
    if (l.type === "put-spread" && l.width != null) marks.push(`${px(0.8 * l.width)} (80% of its width)`);
    line = vixHedge ? `The line is ${marks[0]}. ${why}` : `The line is ${marks.join(", or ")}, or VIX at 40.`;
  }
  return { verb: "HOLD", text: `${l.qty} × ${what(l, l.qty)} at about ${px(each)} (${times}). ${line}` };
}

const ORDER: BriefVerb[] = ["SELL", "ROLL", "LEAVE", "HOLD", "BUY"];

export function hedgeBrief(r: HedgeReading, previousSetting: string | null = null): HedgeBrief | null {
  if (!r.live) return null;
  const label = SETTING_LABEL[r.live];

  const when = r.today.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const title = `Hedge brief: ${when} New York time`;

  const moved = previousSetting && previousSetting !== r.live && isSetting(previousSetting) ? `, moved from ${SETTING_LABEL[previousSetting]}` : "";
  const votes = r.dial.signals.map((s) => `${s.label} ${s.reading}${s.setting ? ` (${SETTING_LABEL[s.setting]})` : ""}`).join("; ");
  const gap = r.dial.gap != null ? ` VXN − VIX gap ${r.dial.gap.toFixed(1)}, so the tech-only flag is ${r.dial.techOnly ? "on" : "off"}.` : "";
  const dial = `Dial: ${label.toUpperCase()}${moved}. ${votes}. ${r.dial.agree} of ${r.dial.read} read ${label} or worse.${r.dial.tie ? ` That is a tie between ${SETTING_LABEL[r.dial.tie[0]]} and ${SETTING_LABEL[r.dial.tie[1]]}, which leaves the dial at its last logged setting.` : ""}${gap}`;

  const orders: BriefOrder[] = r.lots.map((l) => lotOrder(l, r.rolls[l.id]));
  for (const f of r.flags) orders.push({ verb: "SELL", text: `Account rule: ${f}` });

  // Buying: every plan line priced under its skip line, or the reason there is none.
  const buys: BriefOrder[] = [];
  const held: string[] = []; // funds with a piece ready to buy that has to wait for the last one
  let overSkip = 0;
  let unpriced = 0;
  if (r.plan && r.budget) {
    for (const line of r.plan.lines) {
      const q = line.quote;
      if (!q) {
        if (line.sym !== "VIX") unpriced += 1;
        continue;
      }
      if (!q.ok) {
        overSkip += 1;
        continue;
      }
      if (r.budget.room <= 0 || r.jumped || q.contracts < 1) continue;
      // The newest hedge on this fund is too recent: the page would otherwise offer the same piece again.
      if (r.waits[line.sym]) {
        if (!held.includes(line.sym)) held.push(line.sym);
        continue;
      }
      const strikes = q.shortStrike != null ? `${strike(q.longStrike)}/${strike(q.shortStrike)} put spread` : `${strike(q.longStrike)} put`;
      const skip = line.maxPrice != null ? `, under the ${px(line.maxPrice)} skip line` : "";
      buys.push({ verb: "BUY", text: `${q.contracts} × ${line.sym} ${dayShort(q.exp)} ${strikes}${q.contracts === 1 ? "" : "s"}, limit ${px(q.price)} debit (${money(q.cost)}${skip}). ${line.title}, one piece of this round.` });
    }
  }
  for (const sym of held) {
    const w = r.waits[sym];
    if (!w) continue;
    const pace = r.setting === "calm" ? "Calm buys one third on each of three Fridays" : "the two halves of a round go in 2–3 days apart";
    buys.push({ verb: "BUY", text: `nothing more on ${sym} before ${dayWeek(w.next)}. Its last piece went in ${w.last === r.day ? "today" : `on ${dayWeek(w.last)}`}, and ${pace}.` });
  }
  if (buys.length) orders.push(...buys);
  else {
    const why = !r.budget
      ? "no reading"
      : r.budget.room <= 0
        ? `nothing left to spend (${r.budget.limitedBy ?? "this quarter's budget is used"})`
        : r.jumped
          ? "VIX or VXN is up more than 15% today, and nothing is bought on such a day"
          : overSkip > 0 && unpriced === 0
            ? "every hedge for this setting is priced over its skip line"
            : unpriced > 0
              ? "there are no option chains to price the hedge from; compare the skip line with your broker's quote"
              : `one contract costs more than this piece (${money(r.budget.clip)})`;
    orders.push({ verb: "BUY", text: `none. ${why[0].toUpperCase()}${why.slice(1)}.` });
  }
  orders.sort((a, b) => ORDER.indexOf(a.verb) - ORDER.indexOf(b.verb));

  const lines: string[] = [];
  const e = r.exposure;
  if (e.pct != null && e.ceiling != null) {
    const levered = e.plainPct != null && Math.abs(e.plainPct - e.pct) > 0.005;
    const figure = levered ? `${pc(e.plainPct ?? 0)} plain / ${pc(e.pct)} with ${e.leveraged.map((l) => `${l.sym} at ${l.x}×`).join(", ")}` : pc(e.pct);
    lines.push(`Exposure ${figure} against a ${pc(e.ceiling)} ceiling${e.over > 0 ? `: over by ${money(e.over)}, so no new exposure` : ""}.`);
  }
  const gain = r.bookValue - r.bookCost;
  const protectedBit = r.cover.protectedPct != null ? ` Protected ${pc(r.cover.protectedPct)} of a ${pc(CRASH_FALL)} crash.` : "";
  lines.push(r.lots.length ? `Hedge book ${money(r.bookValue)} on ${money(r.bookCost)} cost (${gain >= 0 ? "+" : "−"}${money(Math.abs(gain))}).${protectedBit}` : `No hedges on.${protectedBit}`);
  if (r.budget) lines.push(`Hedging has cost ${money(r.budget.spentQuarter)} of the ${money(r.budget.quarterHi)} ${label} budget this quarter, and ${money(r.budget.spentYear)} of the ${money(r.budget.yearlyCap)} yearly cap.`);

  const footer = "Prices are marks from the last refresh. Re-price from live quotes: sell at the mid less a third of the bid-ask spread, buy at the mid plus a third. Not investment advice; you decide and place every order.";
  const text = [title, "", dial, "", "Orders:", ...orders.map((o) => `• ${o.verb} ${o.text}`), "", ...lines, "", footer].join("\n");
  return { title, dial, orders, lines, footer, text };
}
