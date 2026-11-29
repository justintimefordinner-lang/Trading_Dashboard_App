// Run the Hedge Desk's routine now, for every account (the "Run now" button).
// The same run happens by itself after each weekday's close. It reads, works the
// numbers and writes the log; it places no orders.
import { demoBlocked } from "@/lib/demo";
import { runHedgeDaily } from "@/lib/hedge-daily";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  try {
    const status = await runHedgeDaily(false);
    if (status.error) return Response.json({ ok: false, error: status.error }, { status: 503 });
    return Response.json({ ok: true, ranAt: status.ranAt });
  } catch {
    return Response.json({ ok: false, error: "The routine could not run." }, { status: 500 });
  }
}
