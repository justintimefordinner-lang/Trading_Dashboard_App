// Fetch the Hedge Desk's Sensa Market data now. Starts the run in the background
// and returns at once; progress shows through /api/sensa/status.
import { demoBlocked } from "@/lib/demo";
import { startSensaRefresh } from "@/lib/sensa-desk";
import { startSensaMarketRefresh } from "@/lib/sensa-market";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  if (!startSensaRefresh()) return Response.json({ ok: false, error: "Connect Sensa Market first." }, { status: 400 });
  // `?market=1` also re-reads the per-ticker market file (gamma, IV rank, flow, dark pool).
  if (new URL(req.url).searchParams.get("market") === "1") startSensaMarketRefresh();
  return Response.json({ ok: true });
}
