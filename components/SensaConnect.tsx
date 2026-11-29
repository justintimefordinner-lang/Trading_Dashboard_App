"use client";

// Sensa Market connection: an optional sign-in that lets the dashboard pull option
// chains and the VIX curve for the Hedge Desk, entirely from Settings.
//
// Same shape as the Schwab connection: start a sign-in, open the link, paste back
// the address the browser lands on. The token stays on the server; this component
// only ever sees a status (see app/api/sensa/* and lib/sensa-auth.ts).
import { useCallback, useEffect, useState } from "react";

interface Status {
  connected: boolean;
  savedAt: string | null;
  expiresAt: string | null;
  awaiting: boolean;
  authorizationUrl: string | null;
  fetching: boolean;
  lastFetchAt: string | null;
  summary: string | null;
  lastError: string | null;
  refused: boolean;
}

const inputClass =
  "w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-text placeholder:text-muted/60 outline-none ring-emerald-400/40 focus:ring-2";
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
  return data;
}

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : iso;
}

export function SensaConnect() {
  const [status, setStatus] = useState<Status | null>(null);
  const [redirectUrl, setRedirectUrl] = useState("");
  const [busy, setBusy] = useState<null | "start" | "submit" | "refresh" | "disconnect">(null);
  const [msg, setMsg] = useState<null | { kind: "ok" | "err"; text: string }>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/sensa/status", { cache: "no-store" });
      if (res.ok) setStatus((await res.json()) as Status);
    } catch {
      // leave the last status up
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  }, [refresh]);

  async function run(kind: "start" | "submit" | "refresh" | "disconnect", fn: () => Promise<string>) {
    setBusy(kind);
    setMsg(null);
    try {
      const text = await fn();
      setMsg({ kind: "ok", text });
      await refresh();
    } catch (err) {
      setMsg({ kind: "err", text: err instanceof Error ? err.message : "That did not work." });
    } finally {
      setBusy(null);
    }
  }

  const start = () =>
    run("start", async () => {
      await postJson("/api/sensa/start");
      setRedirectUrl("");
      return "Sign-in link ready.";
    });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    return run("submit", async () => {
      await postJson("/api/sensa/finish", { url: redirectUrl });
      setRedirectUrl("");
      return "Connected. Fetching the Hedge Desk's data now; it takes about a minute.";
    });
  }

  if (!status) return <p className="text-xs text-muted">Checking the connection…</p>;
  const awaiting = status.awaiting && Boolean(status.authorizationUrl);

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-muted">
        Optional. With a Sensa Market account connected, the dashboard pulls the QQQ and SMH put chains and the VIX curve for the Hedge Desk about every 15
        minutes while the market is open. Your Sensa sign-in stays on this machine, beside the Schwab credentials, and is never shown again.
      </p>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={`rounded-full px-2 py-0.5 font-semibold ring-1 ring-inset ${
            status.connected && !status.refused ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30" : "bg-surface-2 text-muted ring-border"
          }`}
        >
          {status.connected ? (status.refused ? "Sign-in refused" : "Connected") : "Not connected"}
        </span>
        {status.connected && status.savedAt && <span className="text-muted">since {when(status.savedAt)}</span>}
        {status.connected && status.expiresAt && <span className="text-muted">· expires {when(status.expiresAt)}</span>}
      </div>

      {/* Connected: what the last fetch found, and the two actions. */}
      {status.connected && !awaiting && (
        <div className="space-y-2">
          <p className="text-xs leading-relaxed text-muted">
            {status.fetching
              ? "Fetching from Sensa Market…"
              : status.lastFetchAt
                ? `Last fetched ${when(status.lastFetchAt)}: ${status.summary ?? "done"}.`
                : "Nothing fetched yet."}
          </p>
          {status.lastError && !status.fetching && <p className="text-xs text-rose-400">{status.lastError}</p>}
          <div className="flex flex-wrap items-center gap-3">
            {status.refused ? (
              <button onClick={start} disabled={busy === "start"} className={pillButton}>
                {busy === "start" ? "Starting…" : "Connect again"}
              </button>
            ) : (
              <button
                onClick={() =>
                  run("refresh", async () => {
                    await postJson("/api/sensa/refresh");
                    return "Fetching now; it takes about a minute.";
                  })
                }
                disabled={busy === "refresh" || status.fetching}
                className={pillButton}
              >
                {status.fetching ? "Fetching…" : "Fetch now"}
              </button>
            )}
            <button
              type="button"
              className="text-[11px] text-muted underline"
              disabled={busy === "disconnect"}
              onClick={() =>
                run("disconnect", async () => {
                  await postJson("/api/sensa/disconnect");
                  return "Disconnected. The sign-in is deleted from this machine.";
                })
              }
            >
              Disconnect
            </button>
          </div>
        </div>
      )}

      {/* Not connected, no link out yet. */}
      {!status.connected && !awaiting && (
        <div className="space-y-2">
          <button onClick={start} disabled={busy === "start"} className={pillButton}>
            {busy === "start" ? "Starting…" : "Connect Sensa Market"}
          </button>
          <p className="text-[11px] text-muted">You need a Sensa Market account. Nothing is installed and no key is typed in here.</p>
        </div>
      )}

      {/* A link is out: show it and the paste box. */}
      {awaiting && (
        <form onSubmit={submit} className="space-y-3">
          <ol className="list-decimal space-y-2 pl-4 text-xs text-muted">
            <li>
              <a href={status.authorizationUrl ?? "#"} target="_blank" rel="noreferrer" className="font-medium text-emerald-300 underline">
                Sign in to Sensa Market ↗
              </a>{" "}
              and approve the connection.
            </li>
            <li>
              The next page won&apos;t load (that&apos;s normal). Copy the <strong>entire address</strong> from the address bar. It starts with{" "}
              <code className="text-[10px]">http://127.0.0.1:8765/callback?code=…</code>
            </li>
            <li>Paste it below and finish.</li>
          </ol>
          <textarea
            className={`${inputClass} h-20 font-mono text-[11px]`}
            placeholder="http://127.0.0.1:8765/callback?code=…&state=…"
            value={redirectUrl}
            onChange={(e) => setRedirectUrl(e.target.value)}
          />
          <div className="flex items-center gap-3">
            <button type="submit" disabled={busy === "submit" || !redirectUrl.trim()} className={pillButton}>
              {busy === "submit" ? "Finishing…" : "Finish sign-in"}
            </button>
            <button type="button" className="text-[11px] text-muted underline" onClick={start}>
              New link
            </button>
          </div>
        </form>
      )}

      {msg && <p className={`text-xs ${msg.kind === "ok" ? "text-emerald-400" : "text-rose-400"}`}>{msg.text}</p>}
    </div>
  );
}
