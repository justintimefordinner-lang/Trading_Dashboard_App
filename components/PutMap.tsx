"use client";

// Where every bought put and put spread sits against today's price, one panel per
// underlying, with what the whole group pays at expiration after a fall. A bar starts at
// the strike where a position begins to pay; a spread's bar fades past its lower strike,
// where it has paid all it can.
import { Card, SectionTitle } from "@/components/ui";
import { Amt } from "@/components/privacy";
import { fmtMoney } from "@/lib/calc";
import { payAtExpiry, type PutGroup, type PutLine } from "@/lib/puts";

const PAYS = "#0284c7"; // gains as the price falls
const COSTS = "#d97706"; // sold spreads: loses as the price falls
const DROPS = [0, 0.1, 0.2, 0.3];

const signed = (n: number) => `${n < 0 ? "−" : ""}${fmtMoney(Math.abs(n))}`;
const px = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2 })}`;

function Bar({ l, at }: { l: PutLine; at: (price: number) => number }) {
  const color = l.sold ? COSTS : PAYS;
  const top = at(l.top);
  const floor = l.floor == null ? 0 : at(l.floor);
  return (
    <>
      {l.floor != null && floor > 0 && (
        <span className="absolute inset-y-[5px] left-0" style={{ width: `${floor}%`, background: color, opacity: 0.3 }} />
      )}
      <span className="absolute inset-y-[3px] rounded-r" style={{ left: `${floor}%`, width: `${Math.max(top - floor, 0.8)}%`, background: color }} />
    </>
  );
}

function Panel({ g }: { g: PutGroup }) {
  const price = g.price;
  if (price == null) {
    return <p className="px-4 py-3 text-[11px] text-muted">{g.symbol}: no current price, so its puts are only in the lists below.</p>;
  }
  const strikes = g.lines.flatMap((l) => (l.floor == null ? [l.top] : [l.top, l.floor]));
  const hi = Math.max(price, ...strikes) * 1.03;
  const lo = Math.min(price * 0.7, Math.min(...strikes) * 0.97);
  const at = (p: number) => Math.min(100, Math.max(0, ((p - lo) / (hi - lo)) * 100));
  const spot = at(price);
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
              className="relative my-1.5 rounded bg-surface-2"
              title={`${g.symbol} ${l.label}, ${l.dte} days left. ${l.sold ? "Costs money" : "Pays"} below ${px(l.top)}${l.floor == null ? "" : `, most at ${px(l.floor)}`}.`}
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
            <th className="pt-2 text-left font-normal">{g.symbol} at expiration</th>
            {DROPS.map((d) => (
              <th key={d} className="pt-2 text-right font-normal">{d === 0 ? "Unchanged" : `Down ${d * 100}%`}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="pt-0.5">Pays</td>
            {DROPS.map((d) => (
              <td key={d} className="pt-0.5 text-right font-medium">
                <Amt>{signed(g.lines.reduce((s, l) => s + payAtExpiry(l, price * (1 - d)), 0))}</Amt>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function PutMap({ groups }: { groups: PutGroup[] }) {
  if (groups.length === 0) return null;
  const all = groups.flatMap((g) => g.lines);
  const key = (color: string, text: string, faded = false) => (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2 w-3 rounded-sm" style={{ background: color, opacity: faded ? 0.3 : 1 }} />
      {text}
    </span>
  );
  return (
    <div>
      <SectionTitle>Where your puts pay</SectionTitle>
      <Card className="divide-y divide-border">
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2 text-[10px] text-muted">
          {all.some((l) => !l.sold) && key(PAYS, "Gains as the price falls")}
          {all.some((l) => l.sold) && key(COSTS, "Sold: loses as the price falls")}
          {all.some((l) => l.floor != null) && key("#94a3b8", "Faded: spread is at its limit", true)}
        </div>
        {groups.map((g) => <Panel key={g.symbol} g={g} />)}
        <p className="px-4 py-2.5 text-[10px] leading-relaxed text-muted">
          What each position pays if held to its own expiration, before the premium you paid. Before then it can be worth more or less.
          Cash-secured puts and call spreads are not in this picture.
        </p>
      </Card>
    </div>
  );
}
