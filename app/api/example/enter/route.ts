// Turn Example mode on for this browser, held by the PIN the person just chose
// (lib/example-lock.ts). A new PIN is set every time Example mode is entered.
import { cookies } from "next/headers";
import { demoBlocked } from "@/lib/demo";
import { EXAMPLE_COOKIE } from "@/lib/example-mode";
import { EXAMPLE_LOCK_COOKIE, createLock, lockExists, validPin } from "@/lib/example-lock";

export const dynamic = "force-dynamic";

const YEAR = 31_536_000;

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  let pin: unknown;
  try {
    pin = ((await req.json()) as { pin?: unknown }).pin;
  } catch {
    pin = undefined;
  }
  if (!validPin(pin)) return Response.json({ ok: false, error: "Choose a PIN of four digits." }, { status: 400 });

  const store = await cookies();
  // A browser already held by a PIN cannot be given a new one: that would be a way out.
  if (lockExists(store.get(EXAMPLE_LOCK_COOKIE)?.value)) {
    return Response.json({ ok: false, error: "Example mode is already on here. Enter its PIN to leave it first." }, { status: 409 });
  }
  const id = createLock(pin);
  store.set(EXAMPLE_LOCK_COOKIE, id, { path: "/", maxAge: YEAR, sameSite: "lax", httpOnly: true });
  store.set(EXAMPLE_COOKIE, "1", { path: "/", maxAge: YEAR, sameSite: "lax" });
  return Response.json({ ok: true });
}
