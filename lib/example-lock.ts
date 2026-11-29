// The PIN that holds a browser in Example mode.
//
// Example mode exists so the app can be handed to someone without showing real
// figures. Whoever turns it on picks a four-digit PIN, and that PIN is what turns
// it off again. A new PIN is asked for every time Example mode is entered.
//
// How it holds:
//   * the PIN is never kept. A salted scrypt hash is stored here on the server, in
//     data/example-locks.json, under a random id;
//   * the browser gets that id in an httpOnly cookie, so page scripts and the
//     console cannot read or remove it, and while it is present the server serves
//     example data whatever the plain "exampleMode" cookie says;
//   * leaving goes through /api/example/exit, which checks the PIN here and slows
//     down after repeated wrong tries.
//
// What it does not stop: clearing the site's cookies in the browser's own settings
// removes the lock for that browser (that is also the way out of a forgotten PIN),
// and another browser or device was never locked. It keeps a borrowed screen in
// Example mode; it is not a login.
//
// Server-only.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const EXAMPLE_LOCK_COOKIE = "exampleLock";

const FILE = path.join(process.cwd(), "data", "example-locks.json");
const KEEP_MS = 400 * 86_400_000; // a little longer than the cookie lives
const MAX_LOCKS = 500;
const MAX_TRIES = 5;
const WAIT_MS = 60_000;

interface Lock {
  salt: string;
  hash: string;
  at: number;
}
type Locks = Record<string, Lock>;

// Kept in memory too, so a read-only data folder still gets a working lock until the next restart.
const memory: Locks = {};
const tries = new Map<string, { n: number; until: number }>();

function readAll(): Locks {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, "utf8")) as Locks;
    return parsed && typeof parsed === "object" ? { ...memory, ...parsed } : { ...memory };
  } catch {
    return { ...memory };
  }
}

function saveAll(locks: Locks): void {
  for (const id of Object.keys(memory)) if (!(id in locks)) delete memory[id];
  Object.assign(memory, locks);
  try {
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(locks), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  } catch {
    /* nowhere to write: the in-memory copy stands */
  }
}

const digest = (pin: string, salt: string) => crypto.scryptSync(pin, Buffer.from(salt, "hex"), 32).toString("hex");

export const validPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{4}$/.test(pin);

/** Start a lock for this PIN and return the id the browser carries. */
export function createLock(pin: string): string {
  const now = Date.now();
  const all = readAll();
  const kept: Locks = {};
  for (const [id, lock] of Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_LOCKS - 1)) {
    if (now - lock.at < KEEP_MS) kept[id] = lock;
  }
  const id = crypto.randomBytes(16).toString("hex");
  const salt = crypto.randomBytes(16).toString("hex");
  kept[id] = { salt, hash: digest(pin, salt), at: now };
  saveAll(kept);
  return id;
}

export function lockExists(id: string | undefined | null): boolean {
  return Boolean(id && readAll()[id]);
}

/** Check a PIN against a lock. "none": there is no such lock, so nothing holds the browser. */
export function checkLock(id: string, pin: string): "ok" | "wrong" | "wait" | "none" {
  const lock = readAll()[id];
  if (!lock) return "none";
  const t = tries.get(id);
  if (t && t.until > Date.now()) return "wait";
  const given = Buffer.from(digest(pin, lock.salt), "hex");
  const kept = Buffer.from(lock.hash, "hex");
  if (given.length === kept.length && crypto.timingSafeEqual(given, kept)) {
    tries.delete(id);
    return "ok";
  }
  const n = (t?.n ?? 0) + 1;
  tries.set(id, n >= MAX_TRIES ? { n: 0, until: Date.now() + WAIT_MS } : { n, until: 0 });
  return "wrong";
}

export function removeLock(id: string): void {
  const all = readAll();
  if (!(id in all)) return;
  delete all[id];
  saveAll(all);
  tries.delete(id);
}
