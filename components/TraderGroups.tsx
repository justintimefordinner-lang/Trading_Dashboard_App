"use client";

// "Combine accounts" on the Trader page: run two or more accounts as one book.
// The trader then sizes, suggests and notifies for them together under one name,
// and they stop showing on their own. Saved to the app's data folder
// (/api/trader/groups); the trader reads it within seconds. Nothing here places a trade.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui";
import type { TraderGroup } from "@/lib/trader";

export interface GroupAccount {
  id: string;
  label: string;
}

export function TraderGroups({ accounts, initial }: { accounts: GroupAccount[]; initial: TraderGroup[] }) {
  const router = useRouter();
  const [groups, setGroups] = useState(initial);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);

  const labelOf = (id: string) => accounts.find((a) => a.id === id)?.label ?? "an account that is no longer here";
  const taken = new Set(groups.flatMap((g) => g.accounts));
  const free = accounts.filter((a) => !taken.has(a.id));

  async function save(next: TraderGroup[], done: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/trader/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups: next }) });
      const s = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; groups?: TraderGroup[] };
      if (!r.ok || !s.ok) throw new Error(s.error || "Could not save.");
      setGroups(s.groups ?? next);
      setName("");
      setPicked([]);
      setMsg({ text: done, bad: false });
      // The trader notices the change within a few seconds and rewrites its account list.
      setTimeout(() => router.refresh(), 8000);
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : "Could not save.", bad: true });
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const canAdd = name.trim().length > 0 && picked.length >= 2 && !busy;

  return (
    <Card className="mt-3 px-4 py-3">
      <details>
        <summary className="cursor-pointer text-[11px] text-muted">
          <span className="font-medium text-text">Combine accounts</span> ·{" "}
          {groups.length > 0 ? groups.map((g) => `${g.label} (${g.accounts.length})`).join(", ") : "run two or more accounts as one"}
        </summary>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          Accounts you combine are sized, suggested and notified as one account under the name you give them, and stop showing on their own. A
          suggestion says what to trade, not which of the accounts to place it in. The list above updates within a few seconds; the combined
          account&apos;s first suggestions come with the next pass, or on Run now.
        </p>
        {groups.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {groups.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0">
                  <span className="font-medium text-text">{g.label}</span>
                  <span className="ml-1.5 text-[11px] text-muted">{g.accounts.map(labelOf).join(" + ")}</span>
                </span>
                <button
                  onClick={() => save(groups.filter((x) => x.id !== g.id), `${g.label} split: its accounts run on their own again.`)}
                  disabled={busy}
                  className="shrink-0 rounded-full bg-surface-2 px-3 py-1 text-[11px] font-medium text-muted ring-1 ring-inset ring-border active:bg-surface disabled:opacity-60"
                >
                  Split
                </button>
              </li>
            ))}
          </ul>
        )}
        {free.length >= 2 ? (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Accounts to combine">
              {free.map((a) => (
                <button
                  key={a.id}
                  onClick={() => toggle(a.id)}
                  aria-pressed={picked.includes(a.id)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors ${
                    picked.includes(a.id) ? "bg-emerald-500/20 text-emerald-300 ring-emerald-500/40" : "bg-surface-2 text-muted ring-border active:bg-surface"
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={40}
                placeholder="Name for the combined account"
                aria-label="Name for the combined account"
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-xs text-text placeholder:text-muted"
              />
              <button
                onClick={() => save([...groups, { id: "", label: name.trim(), accounts: picked }], `${name.trim()} combined.`)}
                disabled={!canAdd}
                className="shrink-0 rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/25 hover:bg-emerald-500/15 disabled:opacity-60"
              >
                Combine
              </button>
            </div>
          </div>
        ) : (
          groups.length === 0 && <p className="mt-2 text-[11px] text-muted">There is only one account to run.</p>
        )}
        {msg && <p className={`mt-2 text-[11px] ${msg.bad ? "text-rose-300" : "text-emerald-300"}`}>{msg.text}</p>}
      </details>
    </Card>
  );
}
