// Sign-in to the Sensa Market MCP server, for Settings → Sensa Market connection.
//
// The server signs clients in with an OAuth authorization code and PKCE, after
// registering the client on the fly. It only redirects to https addresses or to
// localhost, and this dashboard is usually reached at a plain-http LAN address, so
// the sign-in is a paste flow, the same shape as the Schwab one:
//
//   1. startLogin() registers this install (once), makes a one-time link and
//      remembers its secret half;
//   2. the user opens the link in their own browser, signs in and approves. The
//      browser is then sent to http://127.0.0.1:8765/callback?code=…, where nothing
//      is listening, and shows an error page;
//   3. the user pastes that address back; finishLogin() trades the code for a token.
//
// The token is a secret. It lives beside the Schwab credentials in the bridge
// state folder (never in data/), in files only this user can read, and is never
// sent to the browser: the routes return status only.
//
// Server-only.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BRIDGE_DIR } from "./bridge-dir";

export const SENSA_MCP_BASE = "https://mcp.sensamarket.com";
export const SENSA_MCP_URL = `${SENSA_MCP_BASE}/mcp`;
const REDIRECT = "http://127.0.0.1:8765/callback";
const CLIENT_NAME = "Portfolio dashboard";
/** A sign-in link older than this is treated as abandoned. */
const PENDING_TTL_MS = 30 * 60_000;

const DIR = path.join(BRIDGE_DIR, "sensa-mcp");
const CLIENT_FILE = path.join(DIR, "client.json");
const TOKEN_FILE = path.join(DIR, "token.json");
const PENDING_FILE = path.join(DIR, "pending.json");

interface Pending {
  state: string;
  verifier: string;
  url: string;
  createdAt: number;
}
interface SavedToken {
  saved_at: number; // seconds
  expires_at: number; // seconds; 0 when the server gave no expiry
  response: { access_token?: string; refresh_token?: string; expires_in?: number };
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
  const res = await fetch(`${SENSA_MCP_BASE}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "sensamarket",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { client_id?: string; error_description?: string };
  if (!res.ok || !json.client_id) throw new Error(json.error_description || "Sensa Market would not register this dashboard.");
  writeSecret(CLIENT_FILE, json);
  return json.client_id;
}

function livePending(): Pending | null {
  const p = readJson<Pending>(PENDING_FILE);
  return p && p.state && p.verifier && Date.now() - p.createdAt < PENDING_TTL_MS ? p : null;
}

export interface SensaAuthStatus {
  connected: boolean;
  savedAt: string | null;
  expiresAt: string | null; // null when the server gave no expiry
  awaiting: boolean; // a sign-in link is out and waiting for the pasted address
  authorizationUrl: string | null;
}

export function sensaAuthStatus(): SensaAuthStatus {
  const t = readJson<SavedToken>(TOKEN_FILE);
  const connected = Boolean(t?.response?.access_token);
  const pending = livePending();
  return {
    connected,
    savedAt: connected && t?.saved_at ? new Date(t.saved_at * 1000).toISOString() : null,
    expiresAt: connected && t?.expires_at ? new Date(t.expires_at * 1000).toISOString() : null,
    awaiting: pending != null,
    authorizationUrl: pending?.url ?? null,
  };
}

/** The saved access token, or null when not signed in. Never leaves the server. */
export function sensaAccessToken(): string | null {
  const token = readJson<SavedToken>(TOKEN_FILE)?.response?.access_token;
  return typeof token === "string" && token ? token : null;
}

/** Make a fresh sign-in link. Any earlier link stops working. */
export async function startSensaLogin(): Promise<string> {
  const id = await clientId();
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const q = new URLSearchParams({
    response_type: "code",
    client_id: id,
    redirect_uri: REDIRECT,
    scope: "sensamarket",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: SENSA_MCP_URL,
  });
  const url = `${SENSA_MCP_BASE}/oauth/authorize?${q.toString()}`;
  writeSecret(PENDING_FILE, { state, verifier, url, createdAt: Date.now() } satisfies Pending);
  return url;
}

/** Trade the pasted redirect address for a token. Throws with a message fit to show. */
export async function finishSensaLogin(pasted: string): Promise<void> {
  const pending = livePending();
  if (!pending) throw new Error("That sign-in link has expired. Start again for a new one.");
  // Only the part after the "?" matters. Phone browsers copy the address without
  // its "http://", and some people paste just the query, so no form is required:
  // whatever follows the first "?" (or the whole paste) is read as the parameters.
  const text = pasted.replace(/\s+/g, ""); // a wrapped copy can carry line breaks
  const mark = text.indexOf("?");
  const params = new URLSearchParams((mark >= 0 ? text.slice(mark + 1) : text).split("#")[0]);
  const denied = params.get("error");
  if (denied) throw new Error(`Sensa Market did not approve the sign-in (${denied}).`);
  const code = params.get("code");
  if (!code) throw new Error("That address has no code in it. Paste the address the browser ended on; it contains 127.0.0.1:8765/callback?code=");
  if (params.get("state") !== pending.state) throw new Error("That address belongs to an earlier sign-in attempt. Use the newest link, or start again.");

  const id = await clientId();
  const res = await fetch(`${SENSA_MCP_BASE}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: id,
      code_verifier: pending.verifier,
      resource: SENSA_MCP_URL,
    }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as SavedToken["response"] & { error?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || "Sensa Market did not issue a token. Start again for a new link.");
  }
  const now = Math.floor(Date.now() / 1000);
  const saved: SavedToken = { saved_at: now, expires_at: typeof json.expires_in === "number" ? now + json.expires_in : 0, response: json };
  writeSecret(TOKEN_FILE, saved);
  remove(PENDING_FILE);
}

/** Revoke the token with the server (best effort) and delete it here. */
export async function disconnectSensa(): Promise<void> {
  const token = sensaAccessToken();
  const id = readJson<{ client_id?: string }>(CLIENT_FILE)?.client_id;
  if (token && id) {
    try {
      await fetch(`${SENSA_MCP_BASE}/oauth/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, client_id: id }).toString(),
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
