// Finish a Sensa Market sign-in: trade the pasted redirect address for a token,
// then fetch the Hedge Desk's data once in the background.
import { demoBlocked } from "@/lib/demo";
import { finishSensaLogin } from "@/lib/sensa-auth";
import { resetSensaDeskStatus, startSensaRefresh } from "@/lib/sensa-desk";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  let url = "";
  try {
    url = String(((await req.json()) as { url?: unknown })?.url ?? "");
  } catch {
    url = "";
  }
  if (!url.trim()) return Response.json({ ok: false, error: "Paste the address the browser ended on." }, { status: 400 });
  try {
    await finishSensaLogin(url);
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : "The sign-in did not finish." }, { status: 400 });
  }
  resetSensaDeskStatus();
  startSensaRefresh();
  return Response.json({ ok: true });
}
