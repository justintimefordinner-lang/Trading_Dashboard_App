// Start a Forecaster sign-in. The one-time link comes back through /api/forecaster/status.
import { demoBlocked } from "@/lib/demo";
import { startForecasterLogin } from "@/lib/forecaster-auth";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  try {
    await startForecasterLogin();
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : "Could not start the sign-in." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
