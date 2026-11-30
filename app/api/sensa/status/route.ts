// Status of the Sensa Market connection for Settings: whether a sign-in exists,
// whether a sign-in link is waiting for its pasted address, and how the last data
// fetch went. No secrets: the token never leaves the server.
import { DEMO_MODE } from "@/lib/demo";
import { sensaAuthStatus } from "@/lib/sensa-auth";
import { sensaDeskStatus } from "@/lib/sensa-desk";
import { sensaMarketStatus } from "@/lib/sensa-market";

export const dynamic = "force-dynamic";

export async function GET() {
  if (DEMO_MODE) {
    return Response.json({ connected: false, savedAt: null, expiresAt: null, awaiting: false, authorizationUrl: null, fetching: false, lastFetchAt: null, summary: null, lastError: null, refused: false });
  }
  return Response.json({ ...sensaAuthStatus(), ...sensaDeskStatus(), market: sensaMarketStatus() });
}
