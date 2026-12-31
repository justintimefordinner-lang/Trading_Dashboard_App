// Sign-in to the Forecaster MCP server, for Settings → Forecaster connection.
//
// The same paste flow as Sensa Market (lib/sensa-auth.ts): register this install
// once, open a one-time link, paste back the 127.0.0.1 address the browser ends on.
// One difference: these access tokens are short-lived, so the refresh token is used
// to renew them, and each renewal may replace the refresh token too.
//
// Tokens live beside the Schwab credentials in the bridge state folder, readable
// only by this user, and are never sent to the browser. Server-only.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BRIDGE_DIR } from "./bridge-dir";

export const FORECASTER_MCP_URL = "https://mcp.forecaster.biz";
const AUTH_BASE = "https://sweet-fuchsia-56.authkit.app/oauth2"; // named by the server's oauth-protected-resource document
const REDIRECT = "http://127.0.0.1:8765/callback";
const SCOPE = "openid offline_access";
const PENDING_TTL_MS = 30 * 60_000;

const DIR = path.join(BRIDGE_DIR, "forecaster-mcp");
const CLIENT_FILE = path.join(DIR, "client.json");
const TOKEN_FILE = path.join(DIR, "token.json");
const PENDING_FILE = path.join(DIR, "pending.json");

interface Pending {
  state: string;
  verifier: string;
  url: string;
  createdAt: number;
}
interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface SavedToken {
  signed_in_at: number; // seconds
  expires_at: number; // seconds; 0 when the server gave no expiry
  access_token: string;
  refresh_token: string | null;
}

export interface ForecasterAuthStatus {
  connected: boolean;
  savedAt: string | null;
  awaiting: boolean;
  authorizationUrl: string | null;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeSecret(file: string, value: unknown): void {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function remove(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
}

const b64url = (b: Buffer) => b.toString("base64url");

async function clientId(): Promise<string> {
  const saved = readJson<{ client_id?: string }>(CLIENT_FILE);
  if (saved?.client_id) return saved.client_id;
  const res = await fetch(`${AUTH_BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Portfolio dashboard",
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPE,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { client_id?: string; error_description?: string };
  if (!res.ok || !json.client_id) throw new Error(json.error_description || "Forecaster would not register this dashboard.");
  writeSecret(CLIENT_FILE, json);
  return json.client_id;
}

async function tokenRequest(params: Record<string, string>): Promise<{ ok: boolean; status: number; json: TokenResponse }> {
  const res = await fetch(`${AUTH_BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  return { ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as TokenResponse };
}

function saveToken(json: TokenResponse, previous: SavedToken | null): string {
  const now = Math.floor(Date.now() / 1000);
  const access = json.access_token as string;
  writeSecret(TOKEN_FILE, {
    signed_in_at: previous?.signed_in_at ?? now,
    expires_at: typeof json.expires_in === "number" ? now + json.expires_in : 0,
    access_token: access,
    refresh_token: json.refresh_token ?? previous?.refresh_token ?? null,
  } satisfies SavedToken);
  return access;
}

function livePending(): Pending | null {
  const p = readJson<Pending>(PENDING_FILE);
  return p && p.state && p.verifier && Date.now() - p.createdAt < PENDING_TTL_MS ? p : null;
}

export function forecasterAuthStatus(): ForecasterAuthStatus {
  const t = readJson<SavedToken>(TOKEN_FILE);
  const pending = livePending();
  return {
    connected: Boolean(t?.access_token),
    savedAt: t?.signed_in_at ? new Date(t.signed_in_at * 1000).toISOString() : null,
    awaiting: pending != null,
    authorizationUrl: pending?.url ?? null,
  };
}

// One renewal at a time: a refresh token that is replaced on use must not be sent twice.
let renewing: Promise<string | null> | null = null;

async function renew(saved: SavedToken): Promise<string | null> {
  if (!saved.refresh_token) return null;
  const { ok, status, json } = await tokenRequest({ grant_type: "refresh_token", refresh_token: saved.refresh_token, client_id: await clientId() });
  if (ok && json.access_token) return saveToken(json, saved);
  // Only a definite "no" ends the sign-in; an outage must not throw it away.
  if (status === 400 || status === 401) {
    remove(TOKEN_FILE);
    return null;
  }
  throw new Error("Forecaster's sign-in service did not answer. Try again in a minute.");
}

/** A usable access token, renewed when it is about to lapse; null when not signed in. */
export async function forecasterAccessToken(force = false): Promise<string | null> {
  if (renewing) return renewing;
  const saved = readJson<SavedToken>(TOKEN_FILE);
  if (!saved?.access_token) return null;
  const fresh = saved.expires_at === 0 || saved.expires_at - 60 > Date.now() / 1000;
  if (fresh && !force) return saved.access_token;
  renewing = renew(saved).finally(() => {
    renewing = null;
  });
  return renewing;
}

/** Make a fresh sign-in link. Any earlier link stops working. */
export async function startForecasterLogin(): Promise<void> {
  const id = await clientId();
  const verifier = b64url(crypto.randomBytes(48));
  const state = b64url(crypto.randomBytes(16));
  const q = new URLSearchParams({
    response_type: "code",
    client_id: id,
    redirect_uri: REDIRECT,
    scope: SCOPE,
    state,
    code_challenge: b64url(crypto.createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    resource: FORECASTER_MCP_URL,
  });
  writeSecret(PENDING_FILE, { state, verifier, url: `${AUTH_BASE}/authorize?${q}`, createdAt: Date.now() } satisfies Pending);
}

/** Trade the pasted redirect address for tokens. Throws with a message fit to show. */
export async function finishForecasterLogin(pasted: string): Promise<void> {
  const pending = livePending();
  if (!pending) throw new Error("That sign-in link has expired. Start again for a new one.");
  const text = pasted.replace(/\s+/g, ""); // a wrapped copy can carry line breaks
  const mark = text.indexOf("?");
  const params = new URLSearchParams((mark >= 0 ? text.slice(mark + 1) : text).split("#")[0]);
  const denied = params.get("error");
  if (denied) throw new Error(`Forecaster did not approve the sign-in (${denied}).`);
  const code = params.get("code");
  if (!code) throw new Error("That address has no code in it. Paste the address the browser ended on; it contains 127.0.0.1:8765/callback?code=");
  if (params.get("state") !== pending.state) throw new Error("That address belongs to an earlier sign-in attempt. Use the newest link, or start again.");
  const { ok, json } = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT,
    client_id: await clientId(),
    code_verifier: pending.verifier,
    resource: FORECASTER_MCP_URL,
  });
  if (!ok || !json.access_token) throw new Error(json.error_description || json.error || "Forecaster did not issue a token. Start again for a new link.");
  saveToken(json, null);
  remove(PENDING_FILE);
}

/** Revoke the sign-in with the server (best effort) and delete it here. */
export async function disconnectForecaster(): Promise<void> {
  const saved = readJson<SavedToken>(TOKEN_FILE);
  const id = readJson<{ client_id?: string }>(CLIENT_FILE)?.client_id;
  if (saved && id) {
    try {
      await fetch(`${AUTH_BASE}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: saved.refresh_token ?? saved.access_token, client_id: id }).toString(),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      /* the local delete below is what matters */
    }
  }
  remove(TOKEN_FILE);
  remove(PENDING_FILE);
}
