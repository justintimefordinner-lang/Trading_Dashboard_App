"use client";

import Link from "next/link";
import { useState } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { fmtMoney } from "@/lib/calc";
import type { LossRow, RedeployResult, RedeployRow } from "@/lib/tax-plan";
import { usePersistentSet, usePersistentState } from "@/lib/view-state";

export interface Booked {
  short: number;
  long: number;
  trades: number;
}

const GRADE: Record<string, string> = {
  A: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  B: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  C: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
  D: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
};
const pct = (v: number, sign = false) => `${sign && v > 0 ? "+" : ""}${(v * 100).toFixed(0)}%`;
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const tone = (n: number) => (n >= 0 ? "text-emerald-300" : "text-rose-300");

type Sort = "score" | "off" | "target";
const SORTS: [Sort, string][] = [
  ["score", "Score"],
  ["off", "Most off high"],
  ["target", "Target"],
];

export function TaxesView({
  year,
  paper,
  booked,
  losses,
  indexSkipped,
  lossSectors,
  redeploy,
  sectorPct,
  sectorCap,
}: {
  year: string;
  paper: boolean;
  booked: Booked;
  losses: LossRow[];
  indexSkipped: boolean;
  lossSectors: Record<string, string>;
  redeploy: RedeployResult;
  sectorPct: Record<string, number>;
  sectorCap: number;
}) {
  return (
    <>
      {!paper && <Losses year={year} booked={booked} rows={losses} indexSkipped={indexSkipped} sectors={lossSectors} ideas={redeploy.rows} />}
      <Redeploy result={redeploy} sectorPct={sectorPct} sectorCap={sectorCap} />
      <p className="mt-4 px-1 text-[11px] leading-relaxed text-muted">
        A planning estimate, not tax or investment advice. It sees only the accounts connected here, and your broker&apos;s 1099 is the
        final word. If a mark-to-market election (Section 475) covers an account, its open positions count as sold on Dec 31 anyway and
        the wash-sale notes do not apply: ask your CPA before trading on this page.
      </p>
    </>
  );
}

function Losses({ year, booked, rows, indexSkipped, sectors, ideas }: { year: string; booked: Booked; rows: LossRow[]; indexSkipped: boolean; sectors: Record<string, string>; ideas: RedeployRow[] }) {
  const { open, toggle } = usePersistentSet("tax-loss-open");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const pick = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const total = rows.reduce((s, r) => s + r.loss, 0);
  const chosen = rows.filter((r) => picked.has(r.id)).reduce((s, r) => s + r.loss, 0);
  const net = booked.short + booked.long;
  const after = net - chosen;

  return (
    <>
      <SectionTitle>Losses you can still take</SectionTitle>
      <Card className="px-4 py-3">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Tile label={`Booked in ${year}`} value={fmtMoney(net, { sign: true })} cls={tone(net)} />
          <Tile label={picked.size ? `Ticked (${picked.size})` : "Open losses"} value={fmtMoney(-(picked.size ? chosen : total))} cls="text-rose-300" />
          <Tile label="Would leave" value={picked.size ? fmtMoney(after, { sign: true }) : "—"} cls={picked.size ? tone(after) : "text-muted"} />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          {picked.size === 0
            ? "Tick the positions you are thinking of closing to see where the year would end up."
            : after >= 0
              ? `Still a gain for the year, ${fmtMoney(chosen)} smaller than it is now.`
              : `A net loss for the year. Up to $3,000 of it can come off other income ($1,500 if married filing separately); the rest carries into next year.`}
        </p>
        <p className="mt-1 text-[10px] text-muted">
          Booked: {fmtMoney(booked.short, { sign: true })} short-term, {fmtMoney(booked.long, { sign: true })} long-term, from {booked.trades} closed
          trades in the account shown. Before wash-sale adjustments.
        </p>
      </Card>

      {rows.length === 0 ? (
        <Card className="mt-2 px-4 py-4 text-center text-[12px] text-muted">No open position is down by more than $50.</Card>
      ) : (
        <Card className="mt-2 divide-y divide-border overflow-hidden">
          {rows.map((r) => {
            const isOpen = open.has(r.id);
            const sector = sectors[r.symbol];
            const swaps = r.hedge || !sector ? [] : ideas.filter((i) => i.sector === sector && !i.soldAtLoss).slice(0, 4);
            return (
              <div key={r.id}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={picked.has(r.id)}
                    onChange={() => pick(r.id)}
                    aria-label={`Count ${r.symbol} ${r.title}`}
                    className="h-5 w-5 shrink-0 accent-sky-500"
                  />
                  <button type="button" onClick={() => toggle(r.id)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left active:opacity-70">
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold" data-ticker={r.symbol}>{r.symbol}</span>
                        {r.hedge && <Tag cls="bg-violet-500/15 text-violet-300 ring-violet-500/30">Hedge</Tag>}
                        {r.warnings.length > (r.hedge ? 1 : 0) && <Tag cls="bg-amber-500/15 text-amber-300 ring-amber-500/30">Check first</Tag>}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-muted">
                        {r.title}
                        {r.account ? ` · ${r.account}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="tabular block text-sm font-semibold text-rose-300">{fmtMoney(-r.loss)}</span>
                      <span className="tabular block text-[11px] text-muted">
                        {r.lossPct != null ? `${pct(-r.lossPct)} · ` : ""}
                        {isOpen ? "less ▴" : "more ▾"}
                      </span>
                    </span>
                  </button>
                </div>
                {isOpen && (
                  <div className="space-y-1.5 bg-surface-2/40 px-4 py-3 text-[11px] leading-relaxed text-muted">
                    <p>
                      {r.term === "short"
                        ? "Short-term loss: it offsets short-term gains first, the ones taxed at the higher rate."
                        : r.term === "long"
                          ? "Long-term loss: it offsets long-term gains first."
                          : "The broker feed has no purchase date for this one, so check there whether it is short- or long-term."}
                    </p>
                    {r.warnings.map((w) => (
                      <p key={w} className="text-amber-200/90">{w}</p>
                    ))}
                    {r.note && <p>{r.note}</p>}
                    <p>
                      {r.sold
                        ? "Rolling a sold option books this loss, but selling nearly the same contract again within 30 days could be a wash sale."
                        : `Buying ${r.symbol} back within 30 days, in any account including an IRA, puts the loss off or loses it.`}{" "}
                      The IRS does not say how different an option has to be, so a clearly different contract is the safer choice.
                    </p>
                    {swaps.length > 0 && (
                      <p>
                        Same sector, from the list below: <span className="text-text">{swaps.map((s) => s.symbol).join(", ")}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}
      {indexSkipped && (
        <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
          Index options (SPX, NDX, VIX and the like) are left out: they are generally taxed as if sold on Dec 31, so closing them changes little.
        </p>
      )}
    </>
  );
}

function Redeploy({ result, sectorPct, sectorCap }: { result: RedeployResult; sectorPct: Record<string, number>; sectorCap: number }) {
  const { open, toggle } = usePersistentSet("tax-redeploy-open");
  const [sort, setSort] = usePersistentState<Sort>("tax-redeploy-sort", "score");
  const rows =
    sort === "score"
      ? result.rows
      : [...result.rows].sort((a, b) => (sort === "off" ? b.offHigh - a.offHigh : (b.toTarget ?? -9) - (a.toTarget ?? -9)));

  return (
    <>
      <SectionTitle action={result.asOf ? <span className="text-[11px] text-muted">as of {day(result.asOf)}</span> : undefined}>Where to redeploy</SectionTitle>
      <p className="mb-2 px-1 text-[12px] leading-relaxed text-muted">
        Approved companies you do not hold, at least 20% off their high, that score B or better as businesses. A list to research: being down
        and well run does not mean a price recovers. Tap one for the breakdown.
      </p>
      {result.scored === 0 ? (
        <Card className="px-4 py-4 text-[12px] leading-relaxed text-muted">
          No company data yet. The bridge fills it in a few names a minute once it is updated, so a full list takes about 20 minutes.
        </Card>
      ) : rows.length === 0 ? (
        <Card className="px-4 py-4 text-[12px] text-muted">None of the {result.scored} scored names passes right now.</Card>
      ) : (
        <>
          <div className="mb-2 flex gap-1.5 px-1">
            {SORTS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSort(key)}
                aria-pressed={sort === key}
                className={`rounded-full px-3 py-1.5 text-[11px] font-medium ring-1 ring-inset ${sort === key ? "bg-sky-500/15 text-sky-300 ring-sky-500/30" : "bg-surface-2 text-muted ring-border"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <Card className="divide-y divide-border overflow-hidden">
            {rows.map((r) => (
              <Candidate key={r.symbol} r={r} isOpen={open.has(r.symbol)} toggle={() => toggle(r.symbol)} sectorNow={r.sector ? (sectorPct[r.sector] ?? 0) : null} sectorCap={sectorCap} />
            ))}
          </Card>
        </>
      )}
      {result.heldOut.length > 0 && (
        <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">
          Would also pass, but you already hold them: {result.heldOut.join(", ")}.
        </p>
      )}
    </>
  );
}

function Candidate({ r, isOpen, toggle, sectorNow, sectorCap }: { r: RedeployRow; isOpen: boolean; toggle: () => void; sectorNow: number | null; sectorCap: number }) {
  const facts: [string, string, string?][] = [];
  if (r.vs200 != null) facts.push(["200-day average", r.vs200 >= 0 ? `${pct(r.vs200)} above: trend up` : `${pct(-r.vs200)} below: no uptrend yet`, r.vs200 >= 0 ? "text-emerald-300" : "text-amber-300"]);
  if (r.fromLow != null) facts.push(["Above its 52-week low", pct(r.fromLow)]);
  if (r.targetLowPct != null && r.targetHighPct != null) facts.push([`Range of ${r.analysts ?? ""} analyst targets`.replace("  ", " "), `${pct(r.targetLowPct, true)} to ${pct(r.targetHighPct, true)}`]);
  facts.push(["Next earnings", r.earnings ? day(r.earnings) : "not known"]);
  if (r.beta != null) facts.push(["Swings with the market", `${r.beta.toFixed(1)}×`]);
  facts.push(["Cash for one put, about", fmtMoney(r.putCash)]);
  if (sectorNow != null && r.sector) facts.push([`Already in ${r.sector}`, `${pct(sectorNow)} of your money (cap ${pct(sectorCap)})`, sectorNow > sectorCap ? "text-rose-300" : undefined]);

  return (
    <div>
      <button type="button" onClick={toggle} aria-expanded={isOpen} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:opacity-70">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold" data-ticker={r.symbol}>{r.symbol}</span>
            <Tag cls={GRADE[r.quality.grade]}>{r.quality.grade} · {r.quality.score} {isOpen ? "▴" : "▾"}</Tag>
            <span className="text-[11px] text-muted">{r.sector}{r.cyclical ? " · cyclical" : ""}</span>
          </span>
          <span className="mt-0.5 block text-[11px] text-muted">{r.quality.headline}</span>
          {r.soldAtLoss && <span className="mt-0.5 block text-[11px] text-amber-300">You took a loss on it {day(r.soldAtLoss)}: wash-sale risk for 30 days</span>}
        </span>
        <span className="shrink-0 text-right">
          <span className="tabular block text-sm font-semibold text-amber-300">−{pct(r.offHigh)} off high</span>
          {r.toTarget != null && (
            <span className={`tabular block text-[11px] ${r.toTarget >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{pct(r.toTarget, true)} to avg target</span>
          )}
        </span>
      </button>
      {isOpen && (
        <div className="bg-surface-2/40 px-4 py-3">
          <div className="text-[11px] text-muted">{r.name} · {fmtMoney(r.price, { cents: true })}</div>
          <div className="mt-2 space-y-2">
            {r.quality.parts.map((p) => (
              <div key={p.label}>
                <div className="flex justify-between text-[11px]">
                  <span className="font-medium text-text">{p.label}</span>
                  <span className="tabular text-muted">{Math.round(p.points)} of {p.max}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-sky-400" style={{ width: `${(p.points / p.max) * 100}%` }} />
                </div>
                <div className="mt-0.5 text-[10px] text-muted">{p.detail}</div>
              </div>
            ))}
          </div>
          {r.cyclical && (
            <p className="mt-3 text-[11px] leading-relaxed text-amber-200/90">
              Cyclical business: profits swing with chip, metal or energy prices. A high score and a low price-to-earnings can mean profits are near
              a peak, not that the stock is cheap.
            </p>
          )}
          <dl className="mt-3 space-y-1 border-t border-border pt-2 text-[11px]">
            {facts.map(([k, v, cls]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-muted">{k}</dt>
                <dd className={`tabular text-right ${cls ?? "text-text"}`}>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex gap-4 text-[12px] font-medium">
            <Link href={`/chart?symbol=${r.symbol}`} className="text-violet-300 active:opacity-70">Chart ›</Link>
            <Link href="/quant" className="text-emerald-300 active:opacity-70">Put scan ›</Link>
          </div>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, cls }: { label: string; value: string; cls: string }) {
  return (
    <div className="rounded-lg bg-surface-2/60 px-1 py-2">
      <div className="text-[9px] uppercase tracking-wide text-muted">{label}</div>
      <div className={`tabular mt-0.5 text-sm font-semibold ${cls}`}>{value}</div>
    </div>
  );
}

function Tag({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${cls}`}>{children}</span>;
}
