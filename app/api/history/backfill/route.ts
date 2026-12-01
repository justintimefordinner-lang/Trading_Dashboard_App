// Ask the bridge to rebuild the full trade history from Schwab. Write-only: this
// just drops a marker into the bridge's task_inbox/. The bridge (auto_push loop)
// runs `sync_trade_history --full` and reports progress back through the app's
// own data/ folder (read via /api/history/status).
//
// Only the login that owns the account being viewed is asked (every login behind
// the Combined View when that is what is showing): each Schwab login is its own
// bridge, and a rebuild of one must not touch another's history.
import { demoBlocked } from "@/lib/demo";
import { requestHistoryBackfill } from "@/lib/bridge-files";
import { bridgesForAccounts } from "@/lib/bridges";
import { COMBINED_ID, getCombineIds, getSelectedAccountId } from "@/lib/account";
import { getSnapshot } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  try {
    const snap = await getSnapshot();
    const id = await getSelectedAccountId(snap);
    const owners = bridgesForAccounts(id === COMBINED_ID ? await getCombineIds(snap) : [id]);
    if (owners.length === 0) {
      return Response.json({ ok: false, error: "This account is tracked by hand, so there is no Schwab history to build. Switch to a Schwab account first." }, { status: 400 });
    }
    for (const b of owners) requestHistoryBackfill(b);
    return Response.json({ ok: true, logins: owners.map((b) => b.id) });
  } catch {
    return Response.json({ ok: false, error: "Could not start the history rebuild." }, { status: 500 });
  }
}
