"use client";

// The Friday routine from the hedge playbook, as a checklist with this week's
// numbers already filled in beside each step. Ticks are kept in this browser, per
// account and per week, so the list starts clean every Friday without anyone
// clearing it. Nothing here is saved to the server.
import { useEffect, useState } from "react";

export interface RoutineStep {
  id: string;
  text: string;
  now?: string; // this week's reading for the step
}

/** The Friday that closes the current week, as YYYY-MM-DD (a Saturday or Sunday still belongs to the Friday just past). */
function weekKey(d = new Date()): string {
  const day = d.getDay(); // 0 Sun … 6 Sat
  const toFriday = day === 6 ? -1 : day === 0 ? -2 : 5 - day;
  const f = new Date(d.getFullYear(), d.getMonth(), d.getDate() + toFriday);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
}

export function HedgeChecklist({ steps, accountKey }: { steps: RoutineStep[]; accountKey: string }) {
  const [week, setWeek] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const w = weekKey();
    setWeek(w);
    try {
      const raw = localStorage.getItem(`hedgeRoutine:${accountKey}:${w}`);
      setDone(raw ? (JSON.parse(raw) as Record<string, boolean>) : {});
    } catch {
      setDone({});
    }
  }, [accountKey]);

  const toggle = (id: string) => {
    const next = { ...done, [id]: !done[id] };
    setDone(next);
    if (!week) return;
    try {
      localStorage.setItem(`hedgeRoutine:${accountKey}:${week}`, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const count = steps.filter((s) => done[s.id]).length;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-[11px] text-muted">
        <span>{week ? `Week ending Friday ${week}` : "This week"}</span>
        <span className="tabular">
          {count} of {steps.length} done
        </span>
      </div>
      <ul className="space-y-1.5">
        {steps.map((s) => {
          const on = Boolean(done[s.id]);
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => toggle(s.id)}
                aria-pressed={on}
                className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-3 py-2 text-left active:opacity-80"
              >
                <span
                  className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border text-[10px] font-bold ${
                    on ? "border-emerald-400 bg-emerald-500/20 text-emerald-300" : "border-border text-transparent"
                  }`}
                >
                  ✓
                </span>
                <span className="min-w-0">
                  <span className={`block text-[12px] leading-snug ${on ? "text-muted line-through" : ""}`}>{s.text}</span>
                  {s.now && <span className="mt-0.5 block text-[11px] leading-snug text-muted">{s.now}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
