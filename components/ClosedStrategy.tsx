"use client";

// Closed round-trips for covered calls OR bought puts and vertical spreads. Shares the same time
// filter (YTD · calendar-month slider · Today) and stat header as the CSP/LEAP
// closed view, but renders strategy-specific rows. Kept separate from
// ClosedOptions so the proven CSP/LEAP view stays untouched.
import { useMemo, useState } from "react";
import { usePersistentState } from "@/lib/view-state";
import type { ReactNode } from "react";
import { Stat } from "@/components/ui";
import { Amt } from "@/components/privacy";
import { fmtMoney, fmtPct } from "@/lib/calc";
import { inRange, rangeSubLabel, type Range, windowRange } from "@/lib/date-range";
import { TimeFilter } from "@/components/TimeFilter";
import type { ClosedCoveredCall, ClosedLeap, ClosedSpread } from "@/lib/types";

type Item = ClosedCoveredCall | ClosedSpread | ClosedLeap;
const isPut = (it: Item): it is ClosedLeap => "costBasis" in it;
const isSpread = (it: Item): it is ClosedSpread => "shortStrike" in it;
const returnOf = (it: Item) => (isPut(it) ? it.returnPct : isSpread(it) ? it.returnOnRisk : it.returnOnNotional);

const chipFor = (outcome: string) =>
  outcome === "closed_loss"
    ? "bg-rose-500/15 text-rose-300 ring-rose-500/30"
    : "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30";

const chipText = (outcome: string) =>
  outcome === "expired" ? "expired" : outcome === "assigned" ? "called away" : outcome === "closed_loss" ? "loss" : "closed";

export function ClosedStrategy({
  kind,
  items: source,
  initialMode,
  initialMonths,
  initialUntil,
}: {
  kind: "covered" | "spread";
  items: Item[];
  initialMode?: "all" | "ytd" | "months" | "week" | "today";
  initialMonths?: number;
  initialUntil?: number;
}) {
  type Mode = "all" | "ytd" | "months" | "week" | "today";
  const [mode, setMode] = usePersistentState<Mode>("closedstrat-mode", initialMode ?? "months");
  const [months, setMonths] = usePersistentState("closedstrat-months", initialMonths ?? 1);
  // Months back the window ends: 0 = through today. The slider's right-hand handle.
  const [until, setUntil] = usePersistentState("closedstrat-until", initialUntil ?? 0);
  const [openId, setOpenId] = usePersistentState<string | null>("closedstrat-openid", null);
  const [now] = useState(() => Date.now());

  // Click-to-sort on column headers; same column toggles asc/desc, a new column
  // starts descending (top-of-list = biggest / most recent).
  type SortKey = "closedAt" | "return" | "ann" | "pnl";
  const [sortKey, setSortKey] = usePersistentState<SortKey>("closedstrat-sortkey", "closedAt");
  const [sortDir, setSortDir] = usePersistentState<"asc" | "desc">("closedstrat-sortdir", "desc");
  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir("desc");
    }
  };
  const sortVal = (it: Item, k: SortKey): number => {
    switch (k) {
      case "return":
        return returnOf(it);
      case "ann":
        return it.annualized;
      case "pnl":
        return it.realizedPnl;
      default:
        return Date.parse(`${it.closedAt}T00:00:00Z`) || 0;
    }
  };

  const r = useMemo<Range>(() => windowRange(mode, months, until, now), [mode, months, until, now]);

  const items = useMemo(
    () =>
      source
        .filter((it) => inRange(it.closedAt, r))
        .slice()
        .sort((a, b) => {
          const d = sortVal(a, sortKey) - sortVal(b, sortKey);
          return sortDir === "asc" ? d : -d;
        }),
    [source, r, sortKey, sortDir],
  );

  // Stable, position-independent unique key per row — reconstructed ids can
  // collide (same ticker/strike/expiration opened the same day), which corrupts
  // React reconciliation and breaks header sorting after a few clicks.
  const uidOf = useMemo(() => {
    const m = new WeakMap<object, string>();
    source.forEach((s, i) => m.set(s, `r${i}`));
    return (it: object) => m.get(it) ?? "";
  }, [source]);

  const totalPnl = items.reduce((s, it) => s + it.realizedPnl, 0);
  const wins = items.filter((it) => it.realizedPnl > 0).length;
  const pnlText = `${totalPnl >= 0 ? "+" : "−"}${fmtMoney(Math.abs(totalPnl))}`;
  const pnlTone = totalPnl >= 0 ? "text-emerald-400" : "text-rose-400";
  const noun = kind === "covered" ? "Covered call" : "Put & spread";

  return (
    <div>
      {/* Time filter: All · YTD · month slider · Last month over Week / Today */}
      <div className="mt-4">
        <TimeFilter state={{ mode, setMode, months, setMonths, until, setUntil, now }} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat
          label={`${noun} P/L`}
          value={<Amt>{pnlText}</Amt>}
          tone={totalPnl >= 0 ? "pos" : "neg"}
          sub={`${items.length} closed · ${rangeSubLabel(r)}`}
        />
        <Stat
          label="Win rate"
          value={items.length ? `${Math.round((wins / items.length) * 100)}%` : "—"}
          sub={`${wins}/${items.length} profitable`}
        />
      </div>

      {items.length === 0 ? (
        <div className="mt-3 rounded-2xl border border-border bg-surface px-4 py-5 text-center text-sm text-muted">
          Nothing closed in this period.
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-[1.5fr_0.6fr_0.7fr_0.85fr_0.55fr] gap-1 border-b border-border px-1 pb-1 text-[10px] uppercase tracking-wide text-muted">
            <button onClick={() => toggleSort("closedAt")} className={`flex items-center gap-0.5 active:opacity-70 ${sortKey === "closedAt" ? "text-text" : ""}`}>
              Closed · position<Caret on={sortKey === "closedAt"} dir={sortDir} />
            </button>
            <button onClick={() => toggleSort("return")} className={`flex items-center justify-end gap-0.5 active:opacity-70 ${sortKey === "return" ? "text-text" : ""}`}>
              Return<Caret on={sortKey === "return"} dir={sortDir} />
            </button>
            <button onClick={() => toggleSort("ann")} className={`flex items-center justify-end gap-0.5 active:opacity-70 ${sortKey === "ann" ? "text-text" : ""}`}>
              Ann.<Caret on={sortKey === "ann"} dir={sortDir} />
            </button>
            <button onClick={() => toggleSort("pnl")} className={`flex items-center justify-end gap-0.5 active:opacity-70 ${sortKey === "pnl" ? "text-text" : ""}`}>
              P/L<Caret on={sortKey === "pnl"} dir={sortDir} />
            </button>
            <span className="text-right" />
          </div>
          <div className="divide-y divide-border">
            {items.map((it) => {
              const uid = uidOf(it);
              const open = openId === uid;
              const ret = returnOf(it);
              const label =
                isSpread(it)
                  ? `${it.symbol} $${it.shortStrike}/${it.longStrike}${it.optionType === "put" ? "p" : "c"}`
                  : `${it.symbol} $${it.strike}${isPut(it) ? "p" : "c"}`;
              const sub = isSpread(it) ? `${it.optionType === "put" ? "Put" : "Call"} spread` : isPut(it) ? "Bought put" : "Covered call";
              return (
                <div key={uid}>
                  <button
                    onClick={() => setOpenId(open ? null : uid)}
                    className="grid w-full grid-cols-[1.5fr_0.6fr_0.7fr_0.85fr_0.55fr] items-center gap-1 px-1 py-2.5 text-left active:bg-surface-2"
                  >
                    <span className="min-w-0">
                      <span className="text-sm font-medium">
                        {label}
                        {it.contracts > 1 ? ` ×${it.contracts}` : ""}
                      </span>
                      <span className="block text-[10px] text-muted">
                        {it.closedAt} · {sub}
                      </span>
                    </span>
                    <span className={`tabular text-right text-xs ${it.realizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {ret >= 0 ? "+" : ""}
                      {(ret * 100).toFixed(0)}%
                    </span>
                    <span className="tabular text-right text-[11px] text-muted">
                      {it.annualized >= 0 ? "+" : ""}
                      {(it.annualized * 100).toFixed(0)}%
                    </span>
                    <span className={`tabular text-right text-sm font-semibold ${it.realizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      <Amt>{`${it.realizedPnl >= 0 ? "+" : "−"}${fmtMoney(Math.abs(it.realizedPnl))}`}</Amt>
                    </span>
                    <span className="flex justify-end">
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${chipFor(it.outcome)}`}>
                        {chipText(it.outcome)}
                      </span>
                    </span>
                  </button>
                  {open &&
                    (isSpread(it) ? <SpreadRows s={it} /> : isPut(it) ? <PutRows p={it} /> : <CoveredRows c={it} />)}
                </div>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between border-t-2 border-border px-1 pt-2 text-[11px]">
            <span className="font-medium">Total realized P/L</span>
            <span className={`tabular font-semibold ${pnlTone}`}>
              <Amt>{pnlText}</Amt>
            </span>
          </div>
        </>
      )}

      <p className="mt-3 px-1 text-[11px] leading-relaxed text-muted">
        {kind === "covered"
          ? "Realized covered-call round-trips reconstructed from filled option orders. Return is premium net of buy-to-close, on the strike notional."
          : "Realized round-trips for bought puts and vertical spreads (both legs together), reconstructed from filled option orders. Return is on what the put cost, or on the spread's defined risk."}
      </p>
    </div>
  );
}

function CoveredRows({ c }: { c: ClosedCoveredCall }) {
  return (
    <dl className="space-y-1.5 bg-surface-2/40 px-3 pb-3 pt-1 text-[11px]">
      <Row k="Opened → closed" v={`${c.openedAt} → ${c.closedAt} (${c.daysHeld}d held)`} />
      <Row k="Contracts" v={`${c.contracts} (×100 = ${c.contracts * 100} sh)`} />
      <Row
        k="Credit received"
        v={
          <>
            <Amt>{fmtMoney(c.creditReceived, { cents: true })}</Amt>{" "}
            <span className="text-muted">(${c.creditPerShare.toFixed(2)}/sh)</span>
          </>
        }
      />
      <Row k="Cost to close" v={c.outcome === "expired" ? "$0 (expired worthless)" : c.outcome === "assigned" ? "$0 (called away — premium folded into the share sale)" : <Amt>{fmtMoney(c.costToClose, { cents: true })}</Amt>} />
      <Row
        k="Realized P/L"
        v={
          <span className={c.realizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
            <Amt>{`${c.realizedPnl >= 0 ? "+" : "−"}${fmtMoney(Math.abs(c.realizedPnl), { cents: true })}`}</Amt>
          </span>
        }
      />
      <Row k="Return on notional" v={`${(c.returnOnNotional * 100).toFixed(2)}% · ${fmtPct(c.annualized, 0)} annualized`} />
    </dl>
  );
}

function PutRows({ p }: { p: ClosedLeap }) {
  return (
    <dl className="space-y-1.5 bg-surface-2/40 px-3 pb-3 pt-1 text-[11px]">
      <Row k="Opened → closed" v={`${p.openedAt} → ${p.closedAt} (${p.daysHeld}d held)`} />
      <Row k="Contracts" v={`${p.contracts} (×100 = ${p.contracts * 100} sh)`} />
      <Row k="Paid" v={<><Amt>{fmtMoney(p.costBasis, { cents: true })}</Amt> <span className="text-muted">(${p.entryPerShare.toFixed(2)}/sh)</span></>} />
      <Row k="Sold for" v={p.outcome === "expired" ? "$0 (expired worthless)" : <Amt>{fmtMoney(p.proceeds, { cents: true })}</Amt>} />
      <Row
        k="Realized P/L"
        v={
          <span className={p.realizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
            <Amt>{`${p.realizedPnl >= 0 ? "+" : "−"}${fmtMoney(Math.abs(p.realizedPnl), { cents: true })}`}</Amt>
          </span>
        }
      />
      <Row k="Return on cost" v={`${(p.returnPct * 100).toFixed(2)}% · ${fmtPct(p.annualized, 0)} annualized`} />
    </dl>
  );
}

function SpreadRows({ s }: { s: ClosedSpread }) {
  return (
    <dl className="space-y-1.5 bg-surface-2/40 px-3 pb-3 pt-1 text-[11px]">
      <Row k="Opened → closed" v={`${s.openedAt} → ${s.closedAt} (${s.daysHeld}d held)`} />
      <Row k="Structure" v={`$${s.shortStrike} / $${s.longStrike} ${s.optionType} · ${s.width}-wide · ${s.isCredit ? "credit" : "debit"}`} />
      <Row k="Contracts" v={`${s.contracts} (×100)`} />
      <Row
        k={s.isCredit ? "Net credit" : "Net debit"}
        v={
          <>
            <Amt>{fmtMoney(Math.abs(s.netOpen), { cents: true })}</Amt>{" "}
            <span className="text-muted">(${Math.abs(s.netCreditPerShare).toFixed(2)}/sh)</span>
          </>
        }
      />
      <Row k="Cost to close" v={s.outcome === "expired" ? "$0 (expired worthless)" : <Amt>{fmtMoney(s.netClose, { cents: true })}</Amt>} />
      <Row k="Max risk" v={<Amt>{fmtMoney(s.maxRisk)}</Amt>} />
      <Row
        k="Realized P/L"
        v={
          <span className={s.realizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
            <Amt>{`${s.realizedPnl >= 0 ? "+" : "−"}${fmtMoney(Math.abs(s.realizedPnl), { cents: true })}`}</Amt>
          </span>
        }
      />
      <Row k="Return on risk" v={`${(s.returnOnRisk * 100).toFixed(2)}% · ${fmtPct(s.annualized, 0)} annualized`} />
    </dl>
  );
}

function Caret({ on, dir }: { on: boolean; dir: "asc" | "desc" }) {
  if (!on) return null;
  return <span className="text-[7px] leading-none">{dir === "asc" ? "▲" : "▼"}</span>;
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted">{k}</dt>
      <dd className="tabular text-right">{v}</dd>
    </div>
  );
}
