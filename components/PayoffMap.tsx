"use client";

// Where every bought option or spread pays against today's price, one panel per underlying,
// with what the whole group pays at expiration after a move. A bar covers the prices where a
// position pays: below the strike for a put, above it for a call. A spread's bar fades past
// its second strike, where it has paid all it can.
import { useState } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { Amt } from "@/components/privacy";
import { fmtMoney } from "@/lib/calc";
import { payAtExpiry, type PayoffGroup, type PayoffLine } from "@/lib/payoff";

const PAYS = "#0284c7";
const COSTS = "#d97706"; // sold spreads
const MOVES = [-0.2, -0.1, 0, 0.1, 0.2];
const VIX_MOVES = [-0.2, 0, 0.5, 1, 1.5]; // VIX jumps by half or more in the selloffs its calls are for
const FIRST = 4; // panels shown before "Show all"

const signed = (n: number) => `${n < 0 ? "−" : ""}${fmtMoney(Math.abs(n))}`;
const px = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2 })}`;

function Bar({ l, at }: { l: PayoffLine; at: (price: number) => number }) {
  const color = l.sold ? COSTS : PAYS;
  const edge = l.type === "put" ? 0 : 100;
  const start = at(l.start);
  const limit = l.limit == null ? edge : at(l.limit);
  const span = (a: number, b: number) => ({ left: `${Math.min(a, b)}%`, width: `${Math.max(Math.abs(a - b), 0.8)}%` });
  return (
    <>
      {l.limit != null && <span className="absolute inset-y-[5px]" style={{ ...span(limit, edge), background: color, opacity: 0.3 }} />}
      <span
        className={`absolute inset-y-[3px] ${l.type === "put" ? "rounded-r" : "rounded-l"}`}
        style={{ ...span(start, limit), background: color }}
      />
    </>
  );
}

function Panel({ g }: { g: PayoffGroup }) {
  const price = g.price;
  if (price == null) {
    return <p className="px-4 py-3 text-[11px] text-muted">{g.symbol}: no current price, so its positions are only in the lists.</p>;
  }
  const strikes = g.lines.flatMap((l) => (l.limit == null ? [l.start] : [l.start, l.limit]));
  const hi = Math.max(price * 1.2, Math.max(...strikes) * 1.03);
  const lo = Math.min(price * 0.8, Math.min(...strikes) * 0.97);
  const at = (p: number) => Math.min(100, Math.max(0, ((p - lo) / (hi - lo)) * 100));
  const spot = at(price);
  const moves = /^\$?VIX/i.test(g.symbol) ? VIX_MOVES : MOVES;
  return (
    <div className="px-4 py-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold">{g.symbol}</span>
        <span className="tabular text-[11px] text-muted">
          worth <span className="font-medium text-text"><Amt>{signed(g.value)}</Amt></span> now
        </span>
      </div>
      <div className="mt-2 grid grid-cols-[8.5rem_1fr] gap-x-3 text-[11px]">
        <span />
        <span className="relative h-4">
          <span className="tabular absolute whitespace-nowrap text-[10px] font-medium" style={spot > 60 ? { right: `${100 - spot}%` } : { left: `${spot}%` }}>
            {px(price)} today
          </span>
        </span>
        {g.lines.map((l) => (
          <div key={l.id} className="contents">
            <span className="min-w-0 py-0.5 leading-tight">
              <span className="tabular block truncate">{l.label}</span>
              <span className="tabular block text-[10px] text-muted">{l.dte}d{l.sold ? " · sold" : ""}</span>
            </span>
            <span
              className="relative my-1.5 overflow-visible rounded bg-surface-2"
              title={`${g.symbol} ${l.label}, ${l.dte} days left. ${l.sold ? "Costs money" : "Pays"} ${l.type === "put" ? "below" : "above"} ${px(l.start)}${l.limit == null ? "" : `, most at ${px(l.limit)}`}.`}
            >
              <Bar l={l} at={at} />
              <span className="absolute -inset-y-1.5 w-0.5" style={{ left: `${spot}%`, background: "#f8fafc" }} />
            </span>
          </div>
        ))}
        <span />
        <span className="tabular flex justify-between text-[10px] text-muted">
          <span>{px(lo)}</span>
          <span>{px(hi)}</span>
        </span>
      </div>
      <table className="tabular mt-2 w-full border-t border-border text-[11px]">
        <thead>
          <tr className="text-[10px] text-muted">
            <th className="pt-2 text-left font-normal">If {g.symbol} moves</th>
            {moves.map((d) => (
              <th key={d} className="pt-2 text-right font-normal">{d === 0 ? "0%" : `${d > 0 ? "+" : "−"}${Math.abs(d) * 100}%`}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="pt-0.5">Pays</td>
            {moves.map((d) => (
              <td key={d} className="pt-0.5 text-right font-medium">
                <Amt>{signed(g.lines.reduce((s, l) => s + payAtExpiry(l, price * (1 + d)), 0))}</Amt>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function PayoffMap({ groups }: { groups: PayoffGroup[] }) {
  const [all, setAll] = useState(false);
  if (groups.length === 0) return null;
  const lines = groups.flatMap((g) => g.lines);
  const shown = all ? groups : groups.slice(0, FIRST);
  const key = (color: string, text: string, faded = false) => (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2 w-3 rounded-sm" style={{ background: color, opacity: faded ? 0.3 : 1 }} />
      {text}
    </span>
  );
  return (
    <div>
      <SectionTitle>Where they pay</SectionTitle>
      <Card className="divide-y divide-border">
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2 text-[10px] text-muted">
          {lines.some((l) => !l.sold) && key(PAYS, "Pays at these prices")}
          {lines.some((l) => l.sold) && key(COSTS, "Sold: costs you at these prices")}
          {lines.some((l) => l.limit != null) && key("#94a3b8", "Faded: spread is at its limit", true)}
        </div>
        {shown.map((g) => <Panel key={g.symbol} g={g} />)}
        {groups.length > FIRST && (
          <button onClick={() => setAll((v) => !v)} className="w-full px-4 py-2.5 text-left text-[12px] font-medium active:bg-surface-2">
            {all ? "Show fewer" : `Show all ${groups.length} tickers`}
          </button>
        )}
        <p className="px-4 py-2.5 text-[10px] leading-relaxed text-muted">
          What each position pays if held to its own expiration, before the premium you paid or collected. Before then it can be worth more or less.
        </p>
      </Card>
    </div>
  );
}
