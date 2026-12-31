// Disconnect Forecaster: revoke the sign-in with the server and delete it here.
import { demoBlocked } from "@/lib/demo";
import { disconnectForecaster } from "@/lib/forecaster-auth";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  await disconnectForecaster();
  return Response.json({ ok: true });
}
