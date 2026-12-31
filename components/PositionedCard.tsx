"use client";

// "How I'm positioned" on the Hedge Desk, and the same thing as a picture to keep or
// share. The picture is drawn in the browser; nothing is sent anywhere.
import { useState } from "react";
import { Card } from "@/components/ui";
import { fmtMoney } from "@/lib/calc";
import { positioned, type Positioned, type PositionedInput } from "@/lib/positioned";

const usd = (n: number) => `${n < 0 ? "−" : ""}${fmtMoney(Math.abs(Math.round(n)))}`;
const pct = (n: number | null) => (n == null ? "—" : `${n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(2)}%`);
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const W = 2048;
const NAVY = "#14213d";
const BLUE = "#2348b5";
const PEACH = "#ffd9b8";
const GREY = "#5b6478";

function draw(i: PositionedInput, p: Positioned, hideDollars: boolean): string {
  const rowH = 58;
  const cardTop = 270;
  const cardH = Math.max(930, 455 + i.hedges.length * rowH + 190);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = cardTop + cardH + 140;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("This browser could not draw the picture.");
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const text = (s: string, x: number, y: number, size: number, color: string, weight = 400, align: CanvasTextAlign = "left", max?: number) => {
    let px = size;
    do {
      c.font = `${weight} ${px}px ${family}`;
      px -= 2;
    } while (max && px > 16 && c.measureText(s).width > max);
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(s, x, y);
  };
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
  };

  c.fillStyle = "#faf8f1";
  c.fillRect(0, 0, W, canvas.height);
  text("How I’m positioned", 80, 165, 92, NAVY, 700);
  text(day(i.date), W - 80, 160, 40, GREY, 500, "right");

  const cw = 924;
  const lx = 80;
  const rx = W - 80 - cw;
  const pad = 56;

  // Left: the reserve and the guide.
  box(lx, cardTop, cw, cardH, 44, BLUE);
  text(p.label.toUpperCase(), lx + pad, cardTop + 82, 32, "#d5defa", 700);
  text(pct(p.reservePct), lx + pad, cardTop + 210, 124, "#ffffff", 700, "left", hideDollars ? cw - pad * 2 : 520);
  if (!hideDollars) text(usd(p.reserve), lx + cw - pad, cardTop + 205, 50, "#ffffff", 600, "right", 280);
  text(p.sentence, lx + pad, cardTop + 285, 40, PEACH, 600, "left", cw - pad * 2);
  text(i.vxn ? `VXN ${i.vxn.level.toFixed(2)} · ${i.vxn.when}` : "No current reading", lx + pad, cardTop + 342, 31, "#d5defa", 400, "left", cw - pad * 2);
  const gy = cardTop + 440;
  text("VXN", lx + 480, gy, 28, "#d5defa", 600);
  text("Cash", lx + cw - pad - 20, gy, 28, "#d5defa", 600, "right");
  p.guide.forEach((g, n) => {
    const y = gy + 24 + n * 70;
    if (g.here) box(lx + pad - 20, y, cw - pad * 2 + 40, 64, 16, PEACH);
    const ink = g.here ? NAVY : "#ffffff";
    text(g.name, lx + pad, y + 44, 34, ink, g.here ? 700 : 500);
    text(g.level, lx + 480, y + 44, 34, ink, g.here ? 700 : 400);
    text(g.range, lx + cw - pad - 20, y + 44, 34, ink, g.here ? 700 : 500, "right");
  });

  // Right: the hedges.
  box(rx, cardTop, cw, cardH, 44, "#ffffff");
  text("PORTFOLIO HEDGES", rx + pad, cardTop + 82, 32, "#c2570c", 700);
  text(pct(p.valuePct), rx + pad, cardTop + 210, 124, NAVY, 700, "left", hideDollars ? cw - pad * 2 : 520);
  if (!hideDollars) text(usd(p.value), rx + cw - pad, cardTop + 205, 50, NAVY, 600, "right", 280);
  text("of account value, at today’s prices", rx + pad, cardTop + 285, 34, GREY);
  if (i.hedges.length === 0) text("No hedges are open.", rx + pad, cardTop + 400, 34, GREY);
  i.hedges.forEach((h, n) => {
    const y = cardTop + 400 + n * rowH;
    text(day(h.expiration), rx + pad, y, 30, GREY, 400);
    text(`${h.sym} ×${h.qty}  ${h.strikes} ${h.kind}`, rx + pad + 220, y, 31, NAVY, 600, "left", 430);
    text(hideDollars ? pct(i.total > 0 ? h.value / i.total : null) : usd(h.value), rx + cw - pad, y, 31, NAVY, 600, "right");
  });
  box(rx + pad - 16, cardTop + cardH - 160, cw - pad * 2 + 32, 116, 24, "#f3efe2");
  text("Net opening cost", rx + pad + 12, cardTop + cardH - 88, 34, NAVY, 600);
  text(hideDollars ? pct(p.costPct) : `${usd(p.cost)} · ${pct(p.costPct)}`, rx + cw - pad - 12, cardTop + cardH - 88, 36, NAVY, 700, "right");

  const notes = [hideDollars ? "Shares are of account value." : `Account value ${usd(i.total)}.`, "Spreads include both legs."];
  if (p.withBuyingPower) notes.push("Buying power is not withdrawable cash.");
  text(notes.join("  "), 80, canvas.height - 62, 30, GREY);
  return canvas.toDataURL("image/png");
}

export function PositionedCard({ data }: { data: PositionedInput }) {
  const [buyingPower, setBuyingPower] = useState(false);
  const [hideDollars, setHideDollars] = useState(true);
  const [picture, setPicture] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = positioned(data, buyingPower);
  const tone = p.verdict === "within" ? "text-emerald-300" : p.verdict === "below" ? "text-amber-300" : p.verdict === "above" ? "text-sky-300" : "text-muted";

  // A choice that changes the figures makes the picture on screen out of date.
  const change = (fn: () => void) => {
    fn();
    setPicture(null);
  };
  async function make() {
    setError(null);
    try {
      await document.fonts.ready;
      setPicture(draw(data, p, hideDollars));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The picture could not be made.");
    }
  }

  return (
    <Card className="mt-3 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-sm font-semibold">How I&apos;m positioned</div>
        <div className="text-[11px] text-muted">{day(data.date)}</div>
      </div>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted">{p.label}</div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="tabular text-2xl font-bold">{pct(p.reservePct)}</span>
            <span className="tabular text-sm">{usd(p.reserve)}</span>
          </div>
          <div className={`text-[12px] font-medium ${tone}`}>{p.sentence}</div>
          {data.vxn && (
            <div className="text-[11px] text-muted">
              VXN {data.vxn.level.toFixed(2)} · {data.vxn.when}
            </div>
          )}
          <div className="mt-2 space-y-0.5 text-[11px]">
            {p.guide.map((g) => (
              <div key={g.name} className={`grid grid-cols-[1fr_4rem_4rem] rounded px-2 py-0.5 ${g.here ? "bg-orange-200 font-semibold text-slate-900" : "text-muted"}`}>
                <span>{g.name}</span>
                <span className="tabular">{g.level}</span>
                <span className="tabular text-right">{g.range}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="border-t border-border pt-3 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
          <div className="text-[10px] uppercase tracking-wide text-orange-300">Portfolio hedges</div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="tabular text-2xl font-bold">{pct(p.valuePct)}</span>
            <span className="tabular text-sm">{usd(p.value)}</span>
          </div>
          <div className="text-[11px] text-muted">of account value, at current prices</div>
          <div className="mt-2 space-y-1 text-[11px]">
            {data.hedges.length === 0 && <div className="text-muted">No hedges are open.</div>}
            {data.hedges.map((h) => (
              <div key={h.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0">
                  <span className="font-medium">
                    {h.sym} ×{h.qty} {h.strikes} {h.kind}
                  </span>{" "}
                  <span className="text-muted">{day(h.expiration)}</span>
                </span>
                <span className="tabular shrink-0">{usd(h.value)}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 rounded bg-surface-2 px-2 py-1.5 text-[11px]">
            <span className="text-muted">Net opening cost</span>
            <span className="tabular font-semibold">
              {usd(p.cost)} · {pct(p.costPct)}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-[11px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={buyingPower} onChange={(e) => change(() => setBuyingPower(e.target.checked))} />
          Count option buying power
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={hideDollars} onChange={(e) => change(() => setHideDollars(e.target.checked))} />
          Leave dollars out of the picture
        </label>
        <button type="button" onClick={make} className="rounded-full bg-emerald-500/15 px-4 py-1.5 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30 active:bg-emerald-500/25">
          Make picture
        </button>
      </div>
      {error && <p className="mt-2 text-[11px] text-rose-300">{error}</p>}
      {picture && (
        <div className="mt-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser, not a file next/image could fetch */}
          <img src={picture} alt={`How I'm positioned on ${day(data.date)}: ${p.label} ${pct(p.reservePct)}, hedges worth ${pct(p.valuePct)} of the account.`} className="w-full rounded-lg" />
          <a href={picture} download={`how-im-positioned-${data.date}.png`} className="mt-2 inline-block text-xs font-medium text-emerald-300 underline">
            Save picture
          </a>
          <span className="ml-2 text-[11px] text-muted">On a phone you can also press and hold it.</span>
        </div>
      )}
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        Available cash is what is left after the collateral behind sold puts and spreads; below zero means the account is on margin.{" "}
        {buyingPower && !p.withBuyingPower
          ? "Buying power is no larger than the cash here, so it adds nothing."
          : p.withBuyingPower
            ? "Option buying power is used in place of the cash, not on top of it, so no dollar counts twice. It is not cash you can withdraw."
            : "Spreads are shown with both legs together."}
      </p>
    </Card>
  );
}
