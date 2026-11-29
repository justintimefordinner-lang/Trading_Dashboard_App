// Save the note on one line of the Hedge Desk's daily log.
import { demoBlocked } from "@/lib/demo";
import { setHedgeLogNote } from "@/lib/hedge-log";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  let body: { account?: unknown; date?: unknown; note?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "Nothing to save." }, { status: 400 });
  }
  const account = typeof body.account === "string" ? body.account : "";
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : "";
  if (!account || !date) return Response.json({ ok: false, error: "No log line given." }, { status: 400 });
  try {
    if (!setHedgeLogNote(account, date, typeof body.note === "string" ? body.note : "")) {
      return Response.json({ ok: false, error: "That log line does not exist yet. Open the Hedge Desk once today first." }, { status: 404 });
    }
  } catch {
    return Response.json({ ok: false, error: "Could not save." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
