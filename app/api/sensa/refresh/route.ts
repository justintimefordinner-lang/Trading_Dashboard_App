// Fetch the Hedge Desk's Sensa Market data now. Starts the run in the background
// and returns at once; progress shows through /api/sensa/status.
import { demoBlocked } from "@/lib/demo";
import { startSensaRefresh } from "@/lib/sensa-desk";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  if (!startSensaRefresh()) return Response.json({ ok: false, error: "Connect Sensa Market first." }, { status: 400 });
  return Response.json({ ok: true });
}
