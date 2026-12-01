// One-way status read for the trade-history backfill. Returns the sanitized
// history-status.json the bridge writes into this app's own data/ folder
// (status: idle | running | done | error, plus per-bucket counts on done).
//
// It is the status of the login that owns the account being viewed (of every login
// behind the Combined View, as one): a rebuild running on another login is not this
// account's.
import { mergeHistoryStatus, readHistoryStatus } from "@/lib/bridge-files";
import { bridgesForAccounts } from "@/lib/bridges";
import { COMBINED_ID, getCombineIds, getSelectedAccountId } from "@/lib/account";
import { getSnapshot } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snap = await getSnapshot();
    const id = await getSelectedAccountId(snap);
    const owners = bridgesForAccounts(id === COMBINED_ID ? await getCombineIds(snap) : [id]);
    return Response.json(mergeHistoryStatus(owners.map((b) => readHistoryStatus(b))));
  } catch {
    return Response.json(readHistoryStatus());
  }
}
