// Whether this browser is in Example mode, and whether a PIN holds it there. The
// lock cookie is httpOnly, so the Example button asks here instead of reading it.
import { cookies } from "next/headers";
import { DEMO_MODE } from "@/lib/demo";
import { isExampleMode } from "@/lib/example-mode";
import { EXAMPLE_LOCK_COOKIE, lockExists } from "@/lib/example-lock";

export const dynamic = "force-dynamic";

export async function GET() {
  const locked = !DEMO_MODE && lockExists((await cookies()).get(EXAMPLE_LOCK_COOKIE)?.value);
  return Response.json({ on: await isExampleMode(), locked }, { headers: { "Cache-Control": "no-store" } });
}
