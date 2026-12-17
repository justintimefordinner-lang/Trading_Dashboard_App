// Pull the approved list from a Google Sheet. The sheet must be viewable by anyone
// with the link; we fetch its CSV export, find the header row with a "Ticker" (or
// "Symbol") column, and take every valid ticker below it. Group/label rows with an
// empty ticker cell are skipped.
//
// Only Google Sheets URLs are accepted — the export URL is rebuilt from the sheet
// id and tab id, so a pasted link can't point the server anywhere else.
//
// Server-only (touches the filesystem and the network).
import fs from "node:fs";
import path from "node:path";
import { normalizeSymbol } from "./approved";

export const SHEET_PATH = path.join(process.cwd(), "data", "approved-sheet.json");

export type SheetSource = { url: string; syncedAt?: string; count?: number };

export function getSheetSource(): SheetSource | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(SHEET_PATH, "utf8")) as SheetSource;
    return typeof parsed.url === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSheetSource(src: SheetSource): void {
  fs.mkdirSync(path.dirname(SHEET_PATH), { recursive: true });
  fs.writeFileSync(SHEET_PATH, JSON.stringify(src, null, 2), "utf8");
}

/** CSV export URL for a Google Sheets link, or null if it isn't one. */
export function exportUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "docs.google.com") return null;
  const m = u.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (!m) return null;
  const gid = (u.hash.match(/gid=(\d+)/) ?? u.search.match(/gid=(\d+)/))?.[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
}

/** Minimal RFC 4180 parser: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Tickers in sheet order, from the column headed "Ticker" or "Symbol". */
export function tickersFromCsv(text: string): string[] {
  const rows = parseCsv(text);
  let col = -1;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (col < 0) {
      col = r.findIndex((c) => /^(ticker|symbol)s?$/i.test(c.trim()));
      continue;
    }
    const sym = normalizeSymbol(r[col] ?? "");
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
    }
  }
  if (col < 0) throw new Error('No "Ticker" or "Symbol" column found in the sheet');
  return out;
}

/** The sheet's CSV export text. Throws a user-facing message on failure. */
export async function fetchSheetCsv(url: string): Promise<string> {
  const csvUrl = exportUrl(url);
  if (!csvUrl) throw new Error("Paste a Google Sheets link (docs.google.com/spreadsheets/…)");
  const res = await fetch(csvUrl, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15_000) });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("text/csv")) {
    throw new Error("Couldn't read the sheet — set sharing to “Anyone with the link can view”");
  }
  return res.text();
}

export async function fetchSheetTickers(url: string): Promise<string[]> {
  return (await fetchSheet(url)).tickers;
}

/** Tickers plus any basket / risk tags, from one read of the sheet. */
export async function fetchSheet(url: string): Promise<{ tickers: string[]; tags: SheetTags }> {
  const text = await fetchSheetCsv(url);
  const tickers = tickersFromCsv(text);
  if (tickers.length === 0) throw new Error("The sheet's Ticker column is empty");
  return { tickers, tags: tagsFromCsv(text) };
}

// ---- Allocation tags (Risk tab) --------------------------------------------
// The same sheet can carry an "AI Bottlenecks Basket" column and a "Risk Level"
// column next to the tickers. When it does, the sync keeps them (with the company
// name) so the Risk tab's allocation section can group holdings the way the sheet
// does. A sheet without those columns still syncs; it just yields no tags.

export interface TickerTag {
  basket?: string;
  risk?: string; // "Low" | "Medium" | "High"
  name?: string;
}

export interface SheetTags {
  asof?: string | null; // the sheet's own "Data as of …" date, when it states one
  tickers: Record<string, TickerTag>;
}

const RISK_WORDS: Record<string, string> = { low: "Low", medium: "Medium", med: "Medium", high: "High" };

/** Basket / risk / name per ticker, read from the header row that holds "Ticker". */
export function tagsFromCsv(text: string): SheetTags {
  const rows = parseCsv(text);
  let asof: string | null = null;
  let tick = -1;
  let basket = -1;
  let risk = -1;
  let name = -1;
  const tickers: Record<string, TickerTag> = {};
  for (const r of rows) {
    if (tick < 0) {
      const m = r.join(" ").match(/as of\s+([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s+\d{4})/i);
      if (m && !asof) asof = m[1];
      tick = r.findIndex((c) => /^(ticker|symbol)s?$/i.test(c.trim()));
      if (tick >= 0) {
        basket = r.findIndex((c) => /basket/i.test(c));
        risk = r.findIndex((c) => /^risk(\s*level)?$/i.test(c.trim()));
        name = r.findIndex((c) => /^(company|name|company name)$/i.test(c.trim()));
      }
      continue;
    }
    const sym = normalizeSymbol(r[tick] ?? "");
    if (!sym || tickers[sym]) continue;
    const tag: TickerTag = {};
    const b = basket >= 0 ? (r[basket] ?? "").replace(/\s+/g, " ").trim() : "";
    if (b) tag.basket = b;
    const rk = risk >= 0 ? RISK_WORDS[(r[risk] ?? "").trim().toLowerCase()] : undefined;
    if (rk) tag.risk = rk;
    const n = name >= 0 ? (r[name] ?? "").trim() : "";
    if (n) tag.name = n;
    if (tag.basket || tag.risk || tag.name) tickers[sym] = tag;
  }
  return { asof, tickers };
}

export const TAGS_PATH = path.join(process.cwd(), "data", "allocation-tags.json");

export interface TagsFile extends SheetTags {
  syncedAt?: string;
  /** Hand corrections, ticker → partial tag. Applied over the sheet's tags. */
  overrides?: Record<string, TickerTag>;
}

export function readTagsFile(): TagsFile | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(TAGS_PATH, "utf8")) as TagsFile;
    return parsed && typeof parsed.tickers === "object" && parsed.tickers ? parsed : null;
  } catch {
    return null;
  }
}

/** Save freshly synced tags, keeping any hand overrides already in the file. */
export function saveSheetTags(tags: SheetTags): void {
  const prev = readTagsFile();
  const out: TagsFile = { asof: tags.asof ?? null, syncedAt: new Date().toISOString(), tickers: tags.tickers };
  if (prev?.overrides && Object.keys(prev.overrides).length) out.overrides = prev.overrides;
  fs.mkdirSync(path.dirname(TAGS_PATH), { recursive: true });
  fs.writeFileSync(TAGS_PATH, JSON.stringify(out, null, 2), "utf8");
}

const TAGS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Tags for the Risk tab. If a sheet is linked and the saved tags are missing or
 * over a day old, re-read the sheet first (so the tags show up without a manual
 * re-sync after this feature lands). Any failure keeps whatever was saved.
 */
export async function getAllocationTags(): Promise<TagsFile | null> {
  const saved = readTagsFile();
  const src = getSheetSource();
  const age = saved?.syncedAt ? Date.now() - Date.parse(saved.syncedAt) : Infinity;
  if (src && !(age < TAGS_MAX_AGE_MS)) {
    try {
      saveSheetTags(tagsFromCsv(await fetchSheetCsv(src.url)));
      return readTagsFile();
    } catch {
      // offline or sheet unshared — fall back to the saved copy
    }
  }
  return saved;
}
