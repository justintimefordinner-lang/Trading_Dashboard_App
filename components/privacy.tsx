"use client";

// "Example mode" toggle. Replaces the old hide/mask behavior: instead of masking
// figures, the whole app renders a self-consistent EXAMPLE dataset (see
// lib/example.ts) so it can be shown to others without exposing real values while
// keeping every feature fully functional. The button sets a cookie and refreshes
// so server-rendered values swap too.
import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { DEMO_MODE } from "@/lib/demo";

const COOKIE = "exampleMode";

// ---- Legacy no-op shims kept so existing imports/usages don't need edits.
export function PrivacyProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
export function ShowAmounts({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
export const usePrivacy = () => ({ hidden: false, toggle: () => {} });

/** Passthrough now that values are swapped at the data layer in example mode. */
export function Amt({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={className}>{children}</span>;
}

function readCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split("; ").some((c) => c === `${COOKIE}=1`);
}

type Step = "set" | "confirm" | "exit";

const STEP_TEXT: Record<Step, { title: string; sub: string }> = {
  set: { title: "Set an exit PIN", sub: "Four digits. You will need it to leave Example mode and show real data again." },
  confirm: { title: "Enter it again", sub: "The same four digits, to be sure of them." },
  exit: { title: "Enter PIN", sub: "The PIN set when Example mode was turned on. It is needed to show real data again." },
};

async function post(url: string, pin?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && data.ok !== false, error: data.error };
  } catch {
    return { ok: false, error: "Could not reach the dashboard. Try again." };
  }
}

/** Toggles example mode for demos. Exported also as HideButton for back-compat.
 *
 *  Turning it on asks for a four-digit PIN, twice. That PIN is then the only way to
 *  turn it off from this browser, and a new one is asked for every time. The PIN is
 *  checked on the server (lib/example-lock.ts), never kept in the page. */
export function ExampleButton() {
  const [on, setOn] = useState(false);
  const [locked, setLocked] = useState(true); // assume held until the server says otherwise
  const [step, setStep] = useState<Step | null>(null);
  const [first, setFirst] = useState("");
  const [digits, setDigits] = useState(["", "", "", ""]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    setOn(readCookie());
    // The lock cookie cannot be read from here, so ask the server what holds this browser.
    fetch("/api/example/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((s: { on?: boolean; locked?: boolean }) => {
        setOn(Boolean(s.on));
        setLocked(Boolean(s.locked));
      })
      .catch(() => {});
  }, []);

  // A demo deployment is permanently in example mode — there's no real data on the
  // host behind it, so a toggle would only ever lead to empty screens.
  if (DEMO_MODE) return null;

  const clear = () => {
    setDigits(["", "", "", ""]);
    setTimeout(() => boxes.current[0]?.focus(), 50);
  };
  const open = (next: Step) => {
    setErr(null);
    setFirst("");
    setStep(next);
    clear();
  };
  // Full reload (not a soft router.refresh) so the server re-renders with the new
  // cookies reliably in production and on mobile browsers.
  const reload = () => window.location.reload();

  const handleClick = async () => {
    if (!on) return open("set");
    if (locked) return open("exit");
    // In Example mode with no PIN behind it (entered before the PIN existed): nothing to ask for.
    const out = await post("/api/example/exit");
    if (out.ok) reload();
    else open("exit");
  };

  const submit = async (code: string) => {
    if (step === "set") {
      setFirst(code);
      setErr(null);
      setStep("confirm");
      clear();
      return;
    }
    if (step === "confirm" && code !== first) {
      setErr("Those did not match. Start again.");
      setFirst("");
      setStep("set");
      clear();
      return;
    }
    setBusy(true);
    const out = await post(step === "confirm" ? "/api/example/enter" : "/api/example/exit", code);
    setBusy(false);
    if (out.ok) {
      setStep(null);
      reload();
      return;
    }
    setErr(out.error ?? "That did not work. Try again.");
    clear();
  };

  const onDigit = (i: number, v: string) => {
    if (busy) return;
    const d = v.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[i] = d;
    setDigits(next);
    if (d && i < 3) boxes.current[i + 1]?.focus();
    if (next.every((x) => x !== "")) void submit(next.join(""));
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) boxes.current[i - 1]?.focus();
  };

  return (
    <>
      <button
        onClick={handleClick}
        aria-pressed={on}
        title={on ? "Switch back to real data (PIN required)" : "Show example data for a demo. You will set a PIN to leave it."}
        className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition-colors active:bg-surface ${
          on ? "bg-amber-500/15 text-amber-300 ring-amber-500/30" : "bg-surface-2 text-muted ring-border"
        }`}
      >
        <Beaker />
        <span>{on ? "Example on" : "Example"}</span>
      </button>

      {step && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
          onClick={() => setStep(null)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-surface-2 p-5 ring-1 ring-border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-semibold text-text">{STEP_TEXT[step].title}</div>
            <div className="mb-4 mt-0.5 text-xs leading-relaxed text-muted">{STEP_TEXT[step].sub}</div>
            <div className="flex justify-center gap-2.5">
              {[0, 1, 2, 3].map((i) => (
                <input
                  key={i}
                  ref={(el) => {
                    boxes.current[i] = el;
                  }}
                  value={digits[i]}
                  onChange={(e) => onDigit(i, e.target.value)}
                  onKeyDown={(e) => onKey(i, e)}
                  inputMode="numeric"
                  type="password"
                  autoComplete="off"
                  maxLength={1}
                  className={`h-12 w-11 rounded-lg bg-surface text-center text-lg font-semibold text-text outline-none ring-1 ring-inset transition-colors ${
                    err ? "ring-rose-500/60" : "ring-border focus:ring-2 focus:ring-sky-500/50"
                  }`}
                />
              ))}
            </div>
            {err && <div className="mt-3 text-center text-xs text-rose-400">{err}</div>}
            {busy && <div className="mt-3 text-center text-xs text-muted">Checking…</div>}
            <button
              onClick={() => setStep(null)}
              className="mt-4 w-full rounded-lg bg-surface px-3 py-2 text-xs font-medium text-muted ring-1 ring-inset ring-border active:opacity-70"
            >
              Cancel
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// Back-compat alias: pages still import { HideButton }.
export { ExampleButton as HideButton };

function Beaker() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3h6" />
      <path d="M10 3v6.5L4.8 18a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.5V3" />
      <path d="M7.5 14h9" />
    </svg>
  );
}
