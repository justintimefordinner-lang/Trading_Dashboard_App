"use client";

// Shared time-range filter used across the closed views and the P&L page:
// All · YTD · a six-month slider with a handle at each end · Last month over Week / Today.
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SPAN_MONTHS, clampUntil, windowRange, type ClosedMode, type Range } from "@/lib/date-range";

export type TimeMode = ClosedMode;

/** What the filter reads and sets. `months` and `until` are the slider's two ends (see windowRange). */
export interface TimeFilterState {
  mode: TimeMode;
  setMode: (m: TimeMode) => void;
  months: number;
  setMonths: (n: number) => void;
  until: number;
  setUntil: (n: number) => void;
  now: number;
}

export function useTimeFilter(defaultMode: TimeMode = "months", defaultMonths = 1) {
  const [mode, setMode] = useState<TimeMode>(defaultMode);
  const [months, setMonths] = useState(defaultMonths);
  const [until, setUntil] = useState(0);
  const [now] = useState(() => Date.now());
  const range = useMemo<Range>(() => windowRange(mode, months, until, now), [mode, months, until, now]);
  return { mode, setMode, months, setMonths, until, setUntil, now, range };
}

const chip = (active: boolean) =>
  `shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 ring-inset transition-colors ${
    active ? "bg-surface-2 text-text ring-border" : "bg-surface text-muted ring-border active:bg-surface-2/50"
  }`;

type Grab = "from" | "to" | "either";

// The month slider. Stops run from five months back (left) to this month (right).
// The left handle is the first month shown and the right handle the last, so the
// window can be pulled in from either side. Positions are counted in months back.
function MonthSpan({ state }: { state: TimeFilterState }) {
  const { mode, setMode, months, setMonths, until, setUntil, now } = state;
  const on = mode === "months";
  const rail = useRef<HTMLDivElement>(null);
  const grab = useRef<Grab | null>(null);

  const last = SPAN_MONTHS - 1;
  const from = Math.min(last, Math.max(0, months - 1));
  const to = clampUntil(from + 1, until);

  const today = new Date(now);
  const name = (back: number) =>
    new Date(today.getFullYear(), today.getMonth() - back, 1).toLocaleString("en-US", { month: "short" });
  const pct = (back: number) => ((last - back) / last) * 100;
  const label =
    to === 0 ? (from === 0 ? "This month" : `${name(from)} – now`) : from === to ? name(from) : `${name(from)} – ${name(to)}`;

  const set = (f: number, t: number) => {
    if (f !== from) setMonths(f + 1);
    if (t !== to || t !== until) setUntil(t);
    if (!on) setMode("months");
  };
  // Neither handle can cross the other.
  const place = (which: "from" | "to", back: number) =>
    which === "from" ? set(Math.max(back, to), to) : set(from, Math.min(back, from));

  const backAt = (x: number) => {
    const box = rail.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return from;
    const f = Math.min(1, Math.max(0, (x - box.left) / box.width));
    return last - Math.round(f * last);
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the drag still works while the pointer stays over the slider */
    }
    const back = backAt(e.clientX);
    // Take the nearer handle. With both on one month, the side that is pressed, or
    // the direction of the first move, says which one is meant.
    const which: Grab =
      from === to
        ? back > from ? "from" : back < to ? "to" : "either"
        : Math.abs(back - from) <= Math.abs(back - to) ? "from" : "to";
    grab.current = which;
    if (which === "either") set(from, to);
    else place(which, back);
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    let which = grab.current;
    if (!which) return;
    const back = backAt(e.clientX);
    if (which === "either") {
      if (back === from) return;
      which = back > from ? "from" : "to";
      grab.current = which;
    }
    place(which, back);
  };
  const up = () => {
    grab.current = null;
  };
  const key = (which: "from" | "to") => (e: KeyboardEvent<HTMLSpanElement>) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowDown" ? 1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    place(which, Math.min(last, Math.max(0, (which === "from" ? from : to) + step)));
  };

  const thumb = `absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
    on ? "bg-sky-400" : "bg-muted"
  }`;

  return (
    <div
      className={`flex min-w-0 flex-1 flex-col justify-center self-stretch rounded-lg px-3 py-1 ring-1 ring-inset ${
        on ? "bg-surface-2/40 ring-border" : "bg-surface ring-border"
      }`}
    >
      <div className="flex items-center justify-between gap-1 text-[10px] text-muted">
        <span>{name(last)}</span>
        <span className={`truncate font-semibold ${on ? "text-text" : "text-muted"}`}>{label}</span>
        <span>{name(0)}</span>
      </div>
      <div
        onPointerDown={down}
        onPointerMove={drag}
        onPointerUp={up}
        onPointerCancel={up}
        title="Drag either end to set the first and the last month shown"
        className="mt-0.5 cursor-pointer touch-pan-y select-none px-2 py-1"
      >
        <div ref={rail} className="relative h-4">
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-border" />
          {Array.from({ length: SPAN_MONTHS }, (_, back) => (
            <span
              key={back}
              className="absolute top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted/50"
              style={{ left: `${pct(back)}%` }}
            />
          ))}
          <div
            className={`absolute top-1/2 h-1 -translate-y-1/2 rounded-full ${on ? "bg-sky-400" : "bg-muted"}`}
            style={{ left: `${pct(from)}%`, right: `${100 - pct(to)}%` }}
          />
          <span
            role="slider"
            tabIndex={0}
            aria-label="First month shown"
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={last - from}
            aria-valuetext={name(from)}
            onKeyDown={key("from")}
            className={thumb}
            style={{ left: `${pct(from)}%` }}
          />
          <span
            role="slider"
            tabIndex={0}
            aria-label="Last month shown"
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={last - to}
            aria-valuetext={to === 0 ? "now" : name(to)}
            onKeyDown={key("to")}
            className={thumb}
            style={{ left: `${pct(to)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

export function TimeFilter({ state }: { state: TimeFilterState }) {
  const { mode, setMode, months, setMonths, until, setUntil } = state;
  // Last month is the slider with both handles on the month before this one.
  const lastMonth = mode === "months" && months === 2 && until === 1;
  return (
    <div className="flex items-center gap-2">
      <button onClick={() => setMode("all")} className={chip(mode === "all")}>
        All
      </button>
      <button onClick={() => setMode("ytd")} className={chip(mode === "ytd")}>
        YTD
      </button>
      <MonthSpan state={state} />
      <div className="flex shrink-0 flex-col gap-1">
        <button
          onClick={() => {
            setMonths(2);
            setUntil(1);
            setMode("months");
          }}
          className={`${chip(lastMonth)} w-full`}
          title="All of last calendar month"
        >
          Last month
        </button>
        <div className="flex gap-1">
          <button onClick={() => setMode("week")} className={`${chip(mode === "week")} flex-1`} title="This week, Monday to today">
            Week
          </button>
          <button onClick={() => setMode("today")} className={`${chip(mode === "today")} flex-1`}>
            Today
          </button>
        </div>
      </div>
    </div>
  );
}
