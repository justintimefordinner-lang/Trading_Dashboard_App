import { notFound } from "next/navigation";
import { BackLink, Card, PageHeader } from "@/components/ui";
import { ShowAmounts } from "@/components/privacy";
import { TraderList } from "@/components/TraderList";
import { TraderRunButton } from "@/components/TraderRunButton";
import { PaperTrades } from "@/components/PaperTrades";
import { TraderGroups } from "@/components/TraderGroups";
import { describePass, orderSuggestions, readPaper, readSuggestions, readTraderGroups, traderPresent } from "@/lib/trader";
import { readLiveSnapshot } from "@/lib/snapshot";
import { Amt } from "@/components/privacy";

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(Math.round(n)).toLocaleString()}`;

export const dynamic = "force-dynamic";

// Only installs running the trader service have this page: it keys off the
// file that service writes. Everyone else gets the app's 404.
export default async function TraderPage() {
  if (!traderPresent()) notFound();
  const doc = readSuggestions();
  const m = doc?.meta;
  const asOf = m ? new Date(m.asOf) : null;
  const paper = readPaper();
  const pm = paper?.meta;
  const paperPnl = pm ? pm.totalValue - pm.startingCash : 0;
  // Accounts that can be combined: everything the dashboard shows but the paper account,
  // named the way the trader names them.
  const paperId = pm?.accountId ?? "manual-auto-trader";
  const groupAccounts = (readLiveSnapshot()?.accounts ?? [])
    .filter((a) => a.id !== paperId)
    .map((a) => ({ id: a.id, label: a.nickname || `${a.type} ${a.mask}`.trim() }));

  return (
    <main className="px-4" data-wide="1">
      <ShowAmounts>
        <PageHeader
          title="Trader"
          subtitle={
            m
              ? `${m.active} open suggestion${m.active === 1 ? "" : "s"} · last pass ${asOf?.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${m.paused ? " · paused" : ""}${m.ntfy ? "" : " · ntfy not set"}`
              : "No passes yet"
          }
          right={<BackLink />}
        />
        <div className="mt-3 flex items-center justify-end">
          <TraderRunButton />
        </div>
        <Card className="mt-3 px-4 py-3 text-[11px] leading-relaxed text-muted">
          Stage 1: suggestions only. For every account{m?.accounts?.length ? ` (${m.accounts.join(", ")})` : ""} the trader checks puts
          for the 50% close every 15 minutes all session, and at the top of each entry hour ({m?.window ?? "11:00–15:00 ET hourly"}) it
          re-runs the Quant scan and suggests every new put, covered call, portfolio hedge and note the rules allow. The hedge is SMH puts 10% out, 6 to 12 months, half of committed capital, bought at a portfolio high with the VIX under 20 and sold whole at 2.5× its cost. On top of it the trader runs the Hedge page&apos;s playbook (QQQ and SMH puts and put spreads by the dial, inside its budget, with its cash-in ladder) and holds new puts back while real exposure is over the playbook&apos;s ceiling for the VXN zone. Each account lists its new puts
          first, numbered in the order they get capital (no earnings inside the put first, then rank), then closes, calls and notes.{" "}
          <span className="text-emerald-300">Run now</span> does a full pass any time, any day. Anything new goes to your phone, named
          for its account, and is logged here. Mark each one <span className="text-emerald-300">good</span> or{" "}
          <span className="text-rose-300">bad</span> as you review, <span className="text-sky-300">placed it</span> if you traded it
          yourself, or <span className="text-text">skip</span> to stop the reminders. That record is what decides when the next stage —
          placing orders after your approval — is ready. Nothing here places a trade.
        </Card>
        {m?.passes && m.passes.length > 0 && (
          <Card className="mt-3 px-4 py-3">
            <details>
              <summary className="cursor-pointer text-[11px] text-muted">
                <span className="font-medium text-text">Recent passes</span> · last: {m.passes[m.passes.length - 1].kind === "auto" ? "automatic" : "Run now"},{" "}
                {describePass(m.passes[m.passes.length - 1])}
              </summary>
              <ul className="mt-2 space-y-1 text-[11px] text-muted">
                {[...m.passes].reverse().map((p, i) => (
                  <li key={`${p.at}-${i}`} className="flex gap-2">
                    <span className="w-28 shrink-0 tabular">{new Date(p.at).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                    <span className={`w-16 shrink-0 ${p.kind === "auto" ? "" : "text-emerald-300"}`}>{p.kind === "auto" ? "automatic" : "Run now"}</span>
                    <span className={p.error ? "text-rose-300" : p.waiting ? "text-amber-300" : ""}>{describePass(p)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] leading-relaxed text-muted">
                Automatic passes run every 15 minutes from 11:00 ET to the close. A suggestion is sent once, then again only after 24 hours or a 15% price move, so a pass
                with &quot;0 sent&quot; usually means nothing new.
              </p>
            </details>
          </Card>
        )}
        <TraderGroups accounts={groupAccounts} initial={readTraderGroups()} />
        {pm && (
          <Card className="mt-3 px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">{pm.label} · paper</div>
                <div className="text-[11px] text-muted">
                  The rules traded for pretend money, booked as a manual account. Pick it in the account switcher for positions and P&amp;L.
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-sm font-semibold tabular">
                  <Amt>{money(pm.totalValue)}</Amt>
                </div>
                <div className={`text-[11px] tabular ${paperPnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                  <Amt>{signed(paperPnl)}</Amt> on {money(pm.startingCash)}
                </div>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted">
              <span>
                cash <Amt>{money(pm.cash)}</Amt>
              </span>
              <span>{pm.puts} puts</span>
              <span>{pm.calls} calls</span>
              <span>{pm.shareLots} share lots</span>
              <span>{pm.trades} trades</span>
              {!pm.priced && <span className="text-amber-300">not priced by the bridge yet</span>}
            </div>
            <PaperTrades trades={paper!.trades} />
          </Card>
        )}
        <div className="mt-3">
          <TraderList key={`${m?.asOf ?? ""}|${(m?.accounts ?? []).join("|")}`} initial={orderSuggestions(doc?.suggestions ?? [], m?.accounts ?? [])} current={m?.accounts ?? []} />
        </div>
      </ShowAmounts>
    </main>
  );
}
