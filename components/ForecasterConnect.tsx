"use client";

// Forecaster connection: an optional sign-in for the Company check page. Same shape
// as the Sensa Market one: start, open the link, paste back the address the browser
// lands on. This component only ever sees a status (app/api/forecaster/*).
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

interface Status {
  connected: boolean;
  savedAt: string | null;
  awaiting: boolean;
  authorizationUrl: string | null;
}

const pillButton =
  "rounded-full bg-emerald-500/15 px-4 py-1.5 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30 active:bg-emerald-500/25 disabled:opacity-60";

async function postJson(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || "Request failed.");
}

export function ForecasterConnect() {
  const [status, setStatus] = useState<Status | null>(null);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/forecaster/status", { cache: "no-store" });
      if (res.ok) setStatus((await res.json()) as Status);
    } catch {
      // leave the last status up
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const id = setInterval(refresh, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [refresh]);

  async function run(url: string, done: string, body?: unknown) {
    setBusy(true);
    setMsg(null);
    try {
      await postJson(url, body);
      setPasted("");
      setMsg({ ok: true, text: done });
      await refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That did not work." });
    } finally {
      setBusy(false);
    }
  }
  const start = () => run("/api/forecaster/start", "Sign-in link ready.");

  if (!status) return <p className="text-xs text-muted">Checking the connection…</p>;
  const awaiting = status.awaiting && Boolean(status.authorizationUrl);

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-muted">
        Optional. With your own Forecaster account connected, Research → Company check shows a company&apos;s sales, profit, cash, debt and fair value. It
        looks up one company at a time, only when you ask. The sign-in stays on this machine.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={`rounded-full px-2 py-0.5 font-semibold ring-1 ring-inset ${
            status.connected ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30" : "bg-surface-2 text-muted ring-border"
          }`}
        >
          {status.connected ? "Connected" : "Not connected"}
        </span>
        {status.connected && status.savedAt && (
          <span className="text-muted">since {new Date(status.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
        )}
      </div>

      {status.connected && !awaiting && (
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/company" className={pillButton}>
            Open Company check
          </Link>
          <button
            type="button"
            className="text-[11px] text-muted underline"
            disabled={busy}
            onClick={() => run("/api/forecaster/disconnect", "Disconnected. The sign-in is deleted from this machine.")}
          >
            Disconnect
          </button>
        </div>
      )}

      {!status.connected && !awaiting && (
        <button type="button" onClick={start} disabled={busy} className={pillButton}>
          {busy ? "Starting…" : "Connect Forecaster"}
        </button>
      )}

      {awaiting && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run("/api/forecaster/finish", "Connected.", { url: pasted });
          }}
        >
          <ol className="list-decimal space-y-2 pl-4 text-xs text-muted">
            <li>
              <a href={status.authorizationUrl ?? "#"} target="_blank" rel="noreferrer" className="font-medium text-emerald-300 underline">
                Sign in to Forecaster ↗
              </a>{" "}
              and approve the connection.
            </li>
            <li>
              The next page won&apos;t load (that&apos;s normal). Copy the <strong>entire address</strong> from the address bar. It contains{" "}
              <code className="text-[10px]">127.0.0.1:8765/callback?code=…</code>
            </li>
            <li>Paste it below and finish.</li>
          </ol>
          <textarea
            className="h-20 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 font-mono text-[11px] text-text placeholder:text-muted/60 outline-none ring-emerald-400/40 focus:ring-2"
            aria-label="Address the browser ended on"
            placeholder="127.0.0.1:8765/callback?code=…&state=…"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <div className="flex items-center gap-3">
            <button type="submit" disabled={busy || !pasted.trim()} className={pillButton}>
              {busy ? "Working…" : "Finish sign-in"}
            </button>
            <button type="button" className="text-[11px] text-muted underline" onClick={start} disabled={busy}>
              New link
            </button>
          </div>
        </form>
      )}

      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-400" : "text-rose-400"}`}>{msg.text}</p>}
    </div>
  );
}
