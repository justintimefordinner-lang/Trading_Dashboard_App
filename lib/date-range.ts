// Shared date-range presets for the "closed history" / realized-P&L filters.
// Pure functions (take `now` as a param) so they're hydration-safe and reusable
// across CspClosed, LeapClosed, and the Options realized view.

export type RangeKey = "all" | "mtd" | "lastmo" | "30d" | "90d" | "ytd" | "12m";

export const RANGES: { key: RangeKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "mtd", label: "This mo." },
  { key: "lastmo", label: "Last mo." },
  { key: "30d", label: "30d" },
  { key: "90d", label: "90d" },
  { key: "ytd", label: "YTD" },
  { key: "12m", label: "12mo" },
];

/** Inclusive YYYY-MM-DD bounds; null = unbounded on that side. */
export interface Range {
  start: string | null;
  end: string | null;
}

// Local calendar date as YYYY-MM-DD, so it compares lexically against ISO dates.
function ymd(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function resolveRange(key: RangeKey, now: number): Range {
  const d = new Date(now);
  const y = d.getFullYear();
  const mo = d.getMonth();
  switch (key) {
    case "mtd":
      return { start: ymd(new Date(y, mo, 1)), end: null };
    case "lastmo":
      // Full previous calendar month: 1st → last day (day 0 of this month).
      return { start: ymd(new Date(y, mo - 1, 1)), end: ymd(new Date(y, mo, 0)) };
    case "ytd":
      return { start: ymd(new Date(y, 0, 1)), end: null };
    case "30d":
      return { start: ymd(new Date(y, mo, d.getDate() - 30)), end: null };
    case "90d":
      return { start: ymd(new Date(y, mo, d.getDate() - 90)), end: null };
    case "12m":
      return { start: ymd(new Date(y - 1, mo, d.getDate())), end: null };
    default:
      return { start: null, end: null };
  }
}

/** True if an ISO yyyy-mm-dd date falls within the (inclusive) range. */
export function inRange(date: string, r: Range): boolean {
  if (r.start && date < r.start) return false;
  if (r.end && date > r.end) return false;
  return true;
}

/** Human caption for the active range, e.g. "since 2026-06-01" or "May 2026". */
export function rangeSubLabel(r: Range): string {
  if (!r.start && !r.end) return "all time";
  if (r.start && r.end) return `${r.start} → ${r.end}`;
  if (r.start) return `since ${r.start}`;
  return `through ${r.end}`;
}

// The time-window modes used by the closed lists and the P&L card's TimeFilter.
export type ClosedMode = "all" | "ytd" | "months" | "week" | "today";

/** How many calendar months the month slider reaches back, the current one included. */
export const SPAN_MONTHS = 6;

/** Monday of the week `d` falls in, as a local calendar date. */
export function weekStart(d: Date): Date {
  const back = (d.getDay() + 6) % 7; // Mon=0 … Sun=6
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
}

/** `until` held inside the window `months` opens: 0 (through today) … months − 1. */
export function clampUntil(months: number, until: number): number {
  return Math.min(Math.max(0, Math.round(until) || 0), Math.max(0, months - 1));
}

/**
 * The date range a time filter stands for. In "months" mode the window runs from
 * the 1st of the month `months − 1` back (1 = this month) to the last day of the
 * month `until` back, or to today when `until` is 0. So months 2 / until 1 is all
 * of last month and nothing of this one.
 */
export function windowRange(mode: ClosedMode, months: number, until: number, now: number): Range {
  const d = new Date(now);
  const y = d.getFullYear();
  const mo = d.getMonth();
  if (mode === "all") return { start: null, end: null };
  if (mode === "ytd") return { start: ymd(new Date(y, 0, 1)), end: null };
  if (mode === "today") {
    const t = ymd(d);
    return { start: t, end: t };
  }
  if (mode === "week") return { start: ymd(weekStart(d)), end: null }; // Monday → today
  const span = Math.min(SPAN_MONTHS, Math.max(1, Math.round(months) || 1));
  const to = clampUntil(span, until);
  return {
    start: ymd(new Date(y, mo - (span - 1), 1)),
    end: to > 0 ? ymd(new Date(y, mo - to + 1, 0)) : null, // day 0 = last day of the month before
  };
}

/**
 * Parse a closed-view time window out of URL search params so the P&L card's
 * selection can be carried into a strategy's closed page. Returns undefined
 * parts when absent/invalid, letting the component fall back to its defaults.
 */
export function parseClosedWindow(
  range?: string,
  months?: string,
  until?: string,
): { mode?: ClosedMode; months?: number; until?: number } {
  const mode = (["all", "ytd", "months", "week", "today"] as const).includes(range as ClosedMode)
    ? (range as ClosedMode)
    : undefined;
  const m = months != null ? Math.min(SPAN_MONTHS, Math.max(1, Number.parseInt(months, 10) || 1)) : undefined;
  // A link that names a window but no end means "through today", not "whatever was last used".
  const u = until != null ? clampUntil(m ?? SPAN_MONTHS, Number.parseInt(until, 10) || 0) : mode || m != null ? 0 : undefined;
  return { mode, months: m, until: u };
}
