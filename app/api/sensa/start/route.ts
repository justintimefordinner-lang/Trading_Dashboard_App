// Start a Sensa Market sign-in: register this dashboard with the server (once)
// and make a one-time link. The link comes back through /api/sensa/status.
import { demoBlocked } from "@/lib/demo";
import { startSensaLogin } from "@/lib/sensa-auth";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  try {
    await startSensaLogin();
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : "Could not start the sign-in." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
