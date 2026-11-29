// Leave Example mode and show real data again. Needs the PIN chosen when this
// Example session started (lib/example-lock.ts). A browser in Example mode with no
// lock behind it (one that entered before the PIN existed, or whose lock record is
// gone) is let out without one.
import { cookies } from "next/headers";
import { demoBlocked } from "@/lib/demo";
import { EXAMPLE_COOKIE } from "@/lib/example-mode";
import { EXAMPLE_LOCK_COOKIE, checkLock, removeLock } from "@/lib/example-lock";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  let pin: unknown;
  try {
    pin = ((await req.json()) as { pin?: unknown }).pin;
  } catch {
    pin = undefined;
  }
  const store = await cookies();
  const id = store.get(EXAMPLE_LOCK_COOKIE)?.value;
  if (id) {
    const result = checkLock(id, typeof pin === "string" ? pin : "");
    if (result === "wait") return Response.json({ ok: false, error: "Too many wrong tries. Wait a minute, then try again." }, { status: 429 });
    if (result === "wrong") return Response.json({ ok: false, error: "Incorrect PIN. Try again." }, { status: 401 });
    if (result === "ok") removeLock(id);
  }
  store.delete(EXAMPLE_LOCK_COOKIE);
  store.delete(EXAMPLE_COOKIE);
  return Response.json({ ok: true });
}
