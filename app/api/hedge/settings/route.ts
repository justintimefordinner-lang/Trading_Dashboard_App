// Save what the user sets by hand on the Hedge Desk: an account's high-water mark,
// the VIX futures pair, and which closed trades were not hedges. Each field is
// optional; null clears it.
import { demoBlocked } from "@/lib/demo";
import { setHighWater, setManualVx, setNotHedge } from "@/lib/hedge-settings";

export const dynamic = "force-dynamic";

const positive = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  let body: { account?: unknown; highWater?: unknown; vx?: unknown; notHedge?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "Nothing to save." }, { status: 400 });
  }
  const account = typeof body.account === "string" ? body.account.slice(0, 80) : "";
  try {
    if ("highWater" in body) {
      if (!account) return Response.json({ ok: false, error: "No account given." }, { status: 400 });
      if (body.highWater == null) {
        setHighWater(account, null);
      } else {
        const value = positive(body.highWater);
        if (value == null || value > 1e11) return Response.json({ ok: false, error: "Enter the account's best value in dollars." }, { status: 400 });
        setHighWater(account, Math.round(value));
      }
    }
    if ("notHedge" in body) {
      const n = (body.notHedge ?? {}) as { id?: unknown; excluded?: unknown };
      const id = typeof n.id === "string" ? n.id.slice(0, 200) : "";
      if (!account || !id) return Response.json({ ok: false, error: "No trade given." }, { status: 400 });
      setNotHedge(account, id, n.excluded === true);
    }
    if ("vx" in body) {
      if (body.vx == null) {
        setManualVx(null);
      } else {
        const vx = body.vx as { front?: unknown; next?: unknown };
        const front = positive(vx.front);
        const next = positive(vx.next);
        if (front == null || next == null || front < 5 || front > 150 || next < 5 || next > 150) {
          return Response.json({ ok: false, error: "Enter both VIX futures prices, for example 24.55 and 24.00." }, { status: 400 });
        }
        setManualVx({ front, next });
      }
    }
  } catch {
    return Response.json({ ok: false, error: "Could not save." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
