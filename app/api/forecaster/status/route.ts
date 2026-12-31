// Status of the Forecaster connection for Settings. No secrets: the token never leaves the server.
import { DEMO_MODE } from "@/lib/demo";
import { forecasterAuthStatus } from "@/lib/forecaster-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  if (DEMO_MODE) return Response.json({ connected: false, savedAt: null, awaiting: false, authorizationUrl: null });
  return Response.json(forecasterAuthStatus());
}
