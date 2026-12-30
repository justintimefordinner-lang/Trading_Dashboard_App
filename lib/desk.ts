// The Spread Desk is an optional container with its own page (Portfolio_Trader's
// docker-compose.desk.yml). It shares this stack's network, so asking it for its
// status says whether it is installed. No answer, no link.
const INSIDE = process.env.DESK_INTERNAL_URL || "http://desk:8080";
const PORT = process.env.DESK_PORT || "3005";

let askAgain = 0; // after no answer, installs without a desk are not asked again for five minutes

/** True when the desk answers. Gives up quickly: the Research page never waits on it for long. */
export async function readDesk(): Promise<boolean> {
  if (Date.now() < askAgain) return false;
  try {
    const r = await fetch(`${INSIDE}/status`, { cache: "no-store", signal: AbortSignal.timeout(1500) });
    return r.ok && Array.isArray((await r.json())?.books);
  } catch {
    askAgain = Date.now() + 5 * 60_000;
    return false;
  }
}

/** The desk's page at the address the browser already used for the dashboard. */
export function deskHref(host: string | null): string | null {
  if (process.env.DESK_URL) return process.env.DESK_URL;
  try {
    return host ? `http://${new URL(`http://${host}`).hostname}:${PORT}` : null;
  } catch {
    return null;
  }
}
