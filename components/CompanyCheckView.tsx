// One company on a page: what it sells, earns and keeps, what it owes, and what
// Forecaster calculates it is worth. Server component; only the chart is client code.
import type { ReactNode } from "react";
import { Card, SectionTitle, Stat } from "@/components/ui";
import { CompanyChart } from "@/components/CompanyChart";
import { big, mult, px } from "@/lib/company-format";
import type { CompanyCheck } from "@/lib/forecaster";

const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(0)}%`;
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

interface Bar {
  label: string;
  v: number | null;
}

function Bars({ title, rows, show, change = true }: { title: string; rows: Bar[]; show: (v: number | null) => string; change?: boolean }) {
  const vals = rows.map((r) => r.v);
  const hi = Math.max(0, ...vals.map((v) => v ?? 0));
  const lo = Math.min(0, ...vals.map((v) => v ?? 0));
  const span = hi - lo || 1;
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  const a = last?.v;
  const b = prev?.v;
  return (
    <Card className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-sm font-semibold">{title}</div>
        {change && a != null && b != null && b > 0 && (
          <div className="tabular text-[11px] text-muted">
            {pct(a / b - 1)} vs {prev.label}
          </div>
        )}
      </div>
      <div className="mt-3 flex gap-2">
        {rows.map((r) => {
          const v = r.v;
          return (
            <div key={r.label} className="min-w-0 flex-1 text-center">
              <div className={`tabular truncate text-[10px] ${v != null && v < 0 ? "text-rose-300" : "text-text"}`}>{show(v)}</div>
              <div className="relative mt-1 h-20">
                {lo < 0 && <div className="absolute inset-x-0 border-t border-border" style={{ top: `${(hi / span) * 100}%` }} />}
                {v != null && (
                  <div
                    className={`absolute inset-x-[18%] rounded-sm ${v < 0 ? "bg-rose-400/80" : "bg-sky-400/80"}`}
                    style={{ top: `${((hi - Math.max(v, 0)) / span) * 100}%`, height: `${Math.max(1, (Math.abs(v) / span) * 100)}%` }}
                  />
                )}
              </div>
              <div className="mt-1 truncate text-[10px] text-muted">{r.label === "Last 12 mo" ? "12 mo" : r.label}</div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200 ring-1 ring-inset ring-amber-500/20">{children}</p>;
}

export function CompanyCheckView({ c }: { c: CompanyCheck }) {
  const rows = c.ttm ? [...c.years, c.ttm] : c.years;
  const latest = rows[rows.length - 1];
  // Forecaster's own percentage can be measured from an older close, so the gap is worked out here.
  const gap = (v: number | null) => (v != null && c.price ? v / c.price - 1 : null);
  const g = gap(c.fairValue);
  const values = c.methods.filter((m) => m.used && m.value != null).map((m) => m.value as number);
  const spread = values.length > 1 ? { lo: Math.min(...values), hi: Math.max(...values) } : null;
  const net = c.cash != null && c.debt != null ? c.cash - c.debt : null;
  const money = (v: number | null) => big(v, c.reportCurrency);
  const financial = c.sector === "Financial Services";

  return (
    <>
      <div className="mt-4 px-1">
        <div className="text-lg font-semibold">{c.name}</div>
        <div className="text-xs text-muted">
          {c.symbol} · {px(c.price, c.priceCurrency)} at Forecaster&apos;s last update{c.marketCap != null && ` · worth ${big(c.marketCap, c.priceCurrency)}`}
          {c.sector && ` · ${c.sector}`}
        </div>
      </div>

      <SectionTitle>Price against the business</SectionTitle>
      <CompanyChart data={c.chart} priceCurrency={c.priceCurrency} reportCurrency={c.reportCurrency} />

      <SectionTitle>Calculated value</SectionTitle>
      <Card className="px-4 py-3">
        {c.fairValue == null ? (
          <p className="text-sm text-muted">Forecaster has no fair value for this company.</p>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <div className="tabular text-2xl font-semibold">{px(c.fairValue, c.priceCurrency)}</div>
              {g != null && (
                <div className={`text-sm font-medium ${g >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                  {Math.abs(g * 100).toFixed(0)}% {g >= 0 ? "above" : "below"} the price
                </div>
              )}
            </div>
            <div className="mt-1 text-[11px] text-muted">
              Average of the methods used
              {spread && ` · they range from ${px(spread.lo, c.priceCurrency)} to ${px(spread.hi, c.priceCurrency)}`}
            </div>
            {c.methods.length > 0 && (
              <ul className="mt-3 divide-y divide-border">
                {c.methods.map((m) => {
                  const mg = gap(m.value);
                  return (
                    <li key={m.name} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <span className="text-muted">{m.name}</span>
                      <span className="tabular text-right">
                        {m.note ?? (
                          <>
                            {px(m.value, c.priceCurrency)}
                            {mg != null && <span className="ml-2 text-muted">{pct(mg)}</span>}
                          </>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </Card>

      <SectionTitle>Price, cash and debt</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="P/E" value={mult(c.pe)} sub="last 12 months" />
        <Stat label="P/E ahead" value={mult(c.peForward)} sub="on analysts' estimates" />
        <Stat label="Cash" value={big(c.cash, c.reportCurrency)} sub={c.balanceDate ? `at ${day(c.balanceDate)}` : undefined} />
        <Stat
          label="Debt"
          value={big(c.debt, c.reportCurrency)}
          sub={net == null ? undefined : net >= 0 ? `${big(net, c.reportCurrency)} more cash than debt` : `${big(-net, c.reportCurrency)} more debt than cash`}
        />
      </div>
      {c.pePlain != null && c.otherIncomeShare != null && (
        <Note>
          The P/E looks lower than the business alone would give: about {(c.otherIncomeShare * 100).toFixed(0)}% of the last 12 months&apos; pre-tax profit came from
          outside its operations, such as gains on investments. On operating profit it is about <strong>{c.pePlain.toFixed(0)}</strong>{" "}(this app&apos;s estimate).
          Fair values built on those earnings can be too high as well.
        </Note>
      )}
      {c.ttm?.freeCashFlow != null && c.ttm.netIncome != null && c.ttm.netIncome > 0 && c.ttm.freeCashFlow < c.ttm.netIncome * 0.5 && !financial && (
        <Note>
          Free cash flow was {big(c.ttm.freeCashFlow, c.reportCurrency)} against {big(c.ttm.netIncome, c.reportCurrency)} of net income over the last 12 months. The
          rest was spent on things like equipment and buildings, or never arrived as cash.
        </Note>
      )}

      <SectionTitle>Year by year</SectionTitle>
      <div className="space-y-2">
        <Bars title="Sales" rows={rows.map((r) => ({ label: r.label, v: r.sales }))} show={money} />
        <Bars title="Net income" rows={rows.map((r) => ({ label: r.label, v: r.netIncome }))} show={money} />
        <Bars title="Free cash flow" rows={rows.map((r) => ({ label: r.label, v: r.freeCashFlow }))} show={money} />
        {c.peHistory.some((p) => p.pe != null) && (
          <Bars title="P/E at year end" rows={[...c.peHistory.map((p) => ({ label: p.label, v: p.pe })), { label: "Now", v: c.pe }]} show={mult} change={false} />
        )}
      </div>
      {financial && <p className="mt-2 px-1 text-[11px] text-muted">For banks, brokers and insurers, cash, debt and free cash flow include customers&apos; money and say less.</p>}

      {!financial && (c.zscore != null || c.fscore != null || c.mscore != null) && (
        <>
          <SectionTitle>Warning signs</SectionTitle>
          <Card className="divide-y divide-border px-4">
            {c.zscore != null && <Score label="Bankruptcy risk" detail={`Altman Z ${c.zscore.toFixed(1)}`} word={c.zscore >= 3 ? "Low" : c.zscore >= 1.8 ? "Middling" : "High"} bad={c.zscore < 1.8} />}
            {c.fscore != null && <Score label="Financial strength" detail={`Piotroski ${c.fscore} of 9`} word={c.fscore >= 7 ? "Strong" : c.fscore >= 4 ? "Middling" : "Weak"} bad={c.fscore < 4} />}
            {c.mscore != null && <Score label="Signs of dressed-up earnings" detail={`Beneish M ${c.mscore.toFixed(2)}`} word={c.mscore > -1.78 ? "Some" : "None seen"} bad={c.mscore > -1.78} />}
          </Card>
        </>
      )}

      <p className="mt-4 px-1 text-[11px] leading-relaxed text-muted">
        Figures and fair values from Forecaster{latest?.end && `, through ${day(latest.end)}`}; share price history from Yahoo Finance. A fair value is a calculation, not a forecast. For your personal use only.
      </p>
    </>
  );
}

function Score({ label, detail, word, bad }: { label: string; detail: string; word: string; bad: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div>
        <div className="text-xs">{label}</div>
        <div className="text-[11px] text-muted">{detail}</div>
      </div>
      <div className={`text-xs font-medium ${bad ? "text-rose-400" : "text-text"}`}>{word}</div>
    </div>
  );
}
