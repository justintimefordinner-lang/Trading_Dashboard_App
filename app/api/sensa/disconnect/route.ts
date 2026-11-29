// Disconnect Sensa Market: revoke the token with the server and delete it here.
import { demoBlocked } from "@/lib/demo";
import { disconnectSensa } from "@/lib/sensa-auth";
import { resetSensaDeskStatus } from "@/lib/sensa-desk";

export const dynamic = "force-dynamic";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  await disconnectSensa();
  resetSensaDeskStatus();
  return Response.json({ ok: true });
}
