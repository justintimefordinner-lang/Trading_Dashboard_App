// The Hedge Desk's daily log, kept in data/hedge-log.json.
//
// The playbook's routine ends with one line in the log: setting, spend, what was
// bought, what was sold, hedge profit or loss, drawdown. The numbers are written
// here automatically: by the daily run after each weekday's close
// (lib/hedge-daily.ts), and again each time the Hedge Desk is opened, when the
// day's line for that account is replaced with the current reading. The line that
// stays is the last look of the day. What was bought and sold is the one part the
// page cannot know, so each line carries a note the user can type.
//
// Server-only.
import fs from "node:fs";
import path from "node:path";

const FILE = path.join(process.cwd(), "data", "hedge-log.json");
const KEEP = 800; // lines kept, across all accounts

export interface HedgeLogLine {
  date: string; // the market day, YYYY-MM-DD (New York)
  account: string;
  at: string; // when the line was last written
  setting: string | null;
  vxn: number | null;
  vix: number | null;
  gap: number | null;
  curve: string; // the curve reading, in words
  drawdown: number | null; // share below the high-water mark
  total: number;
  spentQuarter: number;
  spentYear: number;
  bookCost: number;
  bookValue: number;
  exposure: number | null; // real exposure as a share of the account
  toSell: number; // hedges on a sell rung
  auto?: boolean; // the daily run wrote this day's line, whether or not the page was opened
  note?: string;
}

/** Today's date in New York, where the market day is counted. */
export function marketDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function readAll(): HedgeLogLine[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, "utf8")) as { lines?: HedgeLogLine[] };
    return Array.isArray(parsed?.lines) ? parsed.lines : [];
  } catch {
    return [];
  }
}

function saveAll(lines: HedgeLogLine[]): void {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ lines: lines.slice(-KEEP) }));
  fs.renameSync(tmp, FILE);
}

/** One account's lines, newest first. */
export function readHedgeLog(account: string): HedgeLogLine[] {
  return readAll()
    .filter((l) => l.account === account)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Write today's line for an account, keeping any note already typed on it.
 *  Never throws: a read-only data folder just means no log. */
export function recordHedgeLog(line: Omit<HedgeLogLine, "note">): void {
  try {
    const all = readAll();
    const i = all.findIndex((l) => l.account === line.account && l.date === line.date);
    if (i >= 0) all[i] = { ...line, auto: line.auto || all[i].auto || undefined, note: all[i].note };
    else all.push(line);
    saveAll(all);
  } catch {
    /* nowhere to write */
  }
}

/** Set the note on one line. False when that line does not exist. */
export function setHedgeLogNote(account: string, date: string, note: string): boolean {
  const all = readAll();
  const i = all.findIndex((l) => l.account === account && l.date === date);
  if (i < 0) return false;
  const text = note.trim().slice(0, 400);
  all[i] = { ...all[i], note: text || undefined };
  saveAll(all);
  return true;
}
