"use client";

// The Hedge Desk's few inputs: refresh the quotes, set an account's high-water
// mark, enter the VIX futures by hand, and note what was bought or sold on a log
// line. Each saves through an API route and then re-renders the server page.
import { useState } from "react";
import { useRouter } from "next/navigation";

const inputClass =
  "w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-text placeholder:text-muted/60 outline-none ring-emerald-400/40 focus:ring-2";
const pillButton =
  "rounded-full bg-emerald-500/15 px-4 py-1.5 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30 active:bg-emerald-500/25 disabled:opacity-60";
const chipButton =
  "rounded-full bg-surface-2 px-3 py-1.5 text-xs font-medium text-text ring-1 ring-inset ring-border active:bg-surface disabled:opacity-60";

async function postJson(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || "That did not save.");
  return data;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Re-read the page's data. With Sensa Market connected, fetch fresh quotes and
 *  chains first and wait for them (about a minute). */
export function RefreshQuotes({ sensaConnected }: { sensaConnected: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setMsg(null);
    try {
      if (sensaConnected) {
        await postJson("/api/sensa/refresh");
        // The fetch runs in the background; watch its status for up to two minutes.
        for (let i = 0; i < 40; i++) {
          await sleep(3000);
          const s = (await fetch("/api/sensa/status", { cache: "no-store" }).then((r) => r.json())) as { fetching?: boolean; lastError?: string | null };
          if (!s.fetching) {
            if (s.lastError) setMsg(s.lastError);
            break;
          }
        }
      }
      router.refresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "The refresh failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={go} disabled={busy} className={chipButton}>
        {busy ? (sensaConnected ? "Fetching quotes…" : "Refreshing…") : "Refresh quotes"}
      </button>
      {msg && <span className="text-[11px] text-rose-400">{msg}</span>}
    </span>
  );
}

/** Set the account's best value by hand, or go back to the recorded history. */
export function HighWaterForm({ account, manual, recorded }: { account: string; manual: number | null; recorded: number }) {
  const router = useRouter();
  const [value, setValue] = useState(manual != null ? String(manual) : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);

  async function save(highWater: number | null) {
    setBusy(true);
    setMsg(null);
    try {
      await postJson("/api/hedge/settings", { account, highWater });
      if (highWater == null) setValue("");
      setMsg({ ok: true, text: highWater == null ? "Back to the recorded history." : "Saved." });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That did not save." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(value.replace(/[$,\s]/g, ""));
        if (Number.isFinite(n) && n > 0) void save(n);
        else setMsg({ ok: false, text: "Enter the account's best value in dollars." });
      }}
    >
      <label className="block text-xs font-medium text-muted" htmlFor="hedge-highwater">
        High-water mark, in dollars
      </label>
      <input
        id="hedge-highwater"
        className={inputClass}
        inputMode="decimal"
        autoComplete="off"
        placeholder={`recorded: ${Math.round(recorded).toLocaleString("en-US")}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className={pillButton}>
          {busy ? "Saving…" : "Save"}
        </button>
        {manual != null && (
          <button type="button" disabled={busy} className="text-[11px] text-muted underline" onClick={() => void save(null)}>
            Use the recorded history
          </button>
        )}
        {msg && <span className={`text-[11px] ${msg.ok ? "text-emerald-400" : "text-rose-400"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

/** Enter this month's and next month's VIX futures by hand. */
export function VixFuturesForm({ front, next }: { front: number | null; next: number | null }) {
  const router = useRouter();
  const [f, setF] = useState(front != null ? String(front) : "");
  const [n, setN] = useState(next != null ? String(next) : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);

  async function save(vx: { front: number; next: number } | null) {
    setBusy(true);
    setMsg(null);
    try {
      await postJson("/api/hedge/settings", { vx });
      if (vx == null) {
        setF("");
        setN("");
      }
      setMsg({ ok: true, text: vx == null ? "Cleared." : "Saved." });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That did not save." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save({ front: Number(f), next: Number(n) });
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-muted" htmlFor="hedge-vx-front">
            This month
          </label>
          <input id="hedge-vx-front" className={inputClass} inputMode="decimal" autoComplete="off" placeholder="24.55" value={f} onChange={(e) => setF(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted" htmlFor="hedge-vx-next">
            Next month
          </label>
          <input id="hedge-vx-next" className={inputClass} inputMode="decimal" autoComplete="off" placeholder="24.00" value={n} onChange={(e) => setN(e.target.value)} />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy || !f.trim() || !n.trim()} className={pillButton}>
          {busy ? "Saving…" : "Save"}
        </button>
        {front != null && (
          <button type="button" disabled={busy} className="text-[11px] text-muted underline" onClick={() => void save(null)}>
            Clear
          </button>
        )}
        {msg && <span className={`text-[11px] ${msg.ok ? "text-emerald-400" : "text-rose-400"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

/** The note on one log line: what was bought, what was sold. */
export function LogNote({ account, date, note }: { account: string; date: string; note: string }) {
  const router = useRouter();
  const [value, setValue] = useState(note);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);

  return (
    <form
      className="mt-1.5 flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          await postJson("/api/hedge/log", { account, date, note: value });
          setMsg({ ok: true, text: "Saved" });
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: err instanceof Error ? err.message : "That did not save." });
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        className={`${inputClass} py-1.5 text-xs`}
        placeholder="Bought, sold, anything else worth a line"
        maxLength={400}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={`Note for ${date}`}
      />
      <button type="submit" disabled={busy || value === note} className={chipButton}>
        {busy ? "…" : "Save"}
      </button>
      {msg && <span className={`shrink-0 text-[11px] ${msg.ok ? "text-emerald-400" : "text-rose-400"}`}>{msg.text}</span>}
    </form>
  );
}

/** Whether a closed index-put trade counts as a hedge. A bearish trade looks the
 *  same in the history, so the user says which is which. */
export function HedgeCountToggle({ account, id, counted }: { account: string; id: string; counted: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function flip() {
    setBusy(true);
    setFailed(false);
    try {
      await postJson("/api/hedge/settings", { account, notHedge: { id, excluded: counted } });
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={flip} disabled={busy} className={chipButton} aria-pressed={!counted}>
      {busy ? "Saving…" : failed ? "Did not save. Try again" : counted ? "Not a hedge" : "Count it as a hedge"}
    </button>
  );
}

/** Run the routine now instead of waiting for the daily run after the close. */
export function RunRoutineNow() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setMsg(null);
    try {
      await postJson("/api/hedge/run");
      router.refresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "The routine could not run.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      {msg && <span className="text-[11px] text-rose-400">{msg}</span>}
      <button type="button" onClick={go} disabled={busy} className={chipButton}>
        {busy ? "Running…" : "Run now"}
      </button>
    </span>
  );
}

/** Copy a block of text (the day's brief) to the clipboard. */
export function CopyText({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  }

  return (
    <button type="button" onClick={copy} className={chipButton}>
      {state === "done" ? "Copied" : state === "failed" ? "Could not copy" : label}
    </button>
  );
}
