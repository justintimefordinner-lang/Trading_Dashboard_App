// Server-side read of the "Example mode" toggle. Server components read it here
// and swap in the example dataset (lib/example.ts) so the whole app — server and
// client rendered — shows demo values consistently.
//
// Two cookies say a browser is in Example mode: the plain "exampleMode" one, which
// client code can read to pick its defaults, and the httpOnly lock cookie set when
// the person entering chose their exit PIN (lib/example-lock.ts). While that lock
// stands the browser stays in Example mode whatever the plain cookie says, so
// editing the plain cookie from the console is not a way back to real data.
import { cookies } from "next/headers";
import { DEMO_MODE } from "./demo";
import { EXAMPLE_LOCK_COOKIE, lockExists } from "./example-lock";

export const EXAMPLE_COOKIE = "exampleMode";

export async function isExampleMode(): Promise<boolean> {
  // A demo deployment is pinned to the example dataset — there's no real data on
  // the host to switch back to, so the cookie never gets a say.
  if (DEMO_MODE) return true;
  try {
    const store = await cookies();
    if (store.get(EXAMPLE_COOKIE)?.value === "1") return true;
    const lock = store.get(EXAMPLE_LOCK_COOKIE)?.value;
    return lock ? lockExists(lock) : false;
  } catch {
    return false;
  }
}
