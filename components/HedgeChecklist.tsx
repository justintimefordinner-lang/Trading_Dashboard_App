// The playbook's routine, step by step, with what each step found. Every step but
// the buying and selling is arithmetic, so it is done for the user: by the daily
// run after each weekday's close and again whenever the page is opened. A step
// marked "!" has found something only a person can do.
export interface RoutineStep {
  id: string;
  text: string;
  now?: string; // what the step found
  mine?: boolean; // it found something for the user to do
}

export function HedgeChecklist({ steps, ready }: { steps: RoutineStep[]; ready: boolean }) {
  return (
    <ul className="space-y-1.5">
      {steps.map((s) => (
        <li key={s.id} className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-3 py-2">
          <span
            className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border text-[10px] font-bold ${
              !ready
                ? "border-border text-muted"
                : s.mine
                  ? "border-amber-400 bg-amber-500/20 text-amber-300"
                  : "border-emerald-400 bg-emerald-500/20 text-emerald-300"
            }`}
            aria-label={!ready ? "waiting for a reading" : s.mine ? "needs you" : "done for you"}
          >
            {!ready ? "·" : s.mine ? "!" : "✓"}
          </span>
          <span className="min-w-0">
            <span className="block text-[12px] leading-snug">{s.text}</span>
            {s.now && <span className={`mt-0.5 block text-[11px] leading-snug ${ready && s.mine ? "text-amber-300" : "text-muted"}`}>{s.now}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
