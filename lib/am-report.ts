// Server-side loader for the AM report (data/am_report.json, written by the Python
// am_report engine). Import only from server components. Returns null when the file
// is absent so the page can show a "run am_report.py" hint instead of crashing.
//
// The bridge builds the report from Schwab data alone, so two of its numbers are
// its own estimates: dealer gamma (worked out from open interest) and IV rank
// (from its own daily log, which needs weeks to fill). With Sensa Market connected
// both are replaced here by Sensa's readings, and each row also gets the session's
// options flow and dark-pool totals, which the bridge has no source for.
import fs from "node:fs";
import path from "node:path";
import type { AmBoardRow, AmReport } from "./am-report-types";
import { exampleAmReport } from "./example-brief";
import { getSensaMarket, type SensaMarketFile } from "./sensa-market-file";

export const AM_REPORT_PATH = path.join(process.cwd(), "data", "am_report.json");

function withSensaRow(row: AmBoardRow, market: SensaMarketFile): AmBoardRow {
  const t = market.tickers[row.sym];
  if (!t || (!t.gamma && !t.ivr && !t.flow && !t.darkPool)) return row;
  const out: AmBoardRow = { ...row, sensa: { gamma: Boolean(t.gamma), ivr: Boolean(t.ivr), maxPain: t.gamma?.maxPain ?? null, flow: t.flow, darkPool: t.darkPool } };
  if (t.gamma) out.gamma = { flip: t.gamma.flip, callWall: t.gamma.callWall, putWall: t.gamma.putWall, net: t.gamma.net };
  if (t.ivr) out.ivr = t.ivr.rank;
  return out;
}

function withSensa(report: AmReport): AmReport {
  const market = getSensaMarket();
  if (!market) return report;
  const rows = (list: AmBoardRow[]) => list.map((r) => withSensaRow(r, market));
  return {
    ...report,
    meta: { ...report.meta, sensaAsOf: market.meta.asOf },
    board: rows(report.board),
    screened: report.screened ? rows(report.screened) : report.screened,
    vrpGroups: Array.isArray(report.vrpGroups) ? report.vrpGroups.map((g) => ({ ...g, members: Array.isArray(g.members) ? rows(g.members) : g.members })) : report.vrpGroups,
  };
}

export function getAmReport(example = false): AmReport | null {
  if (example) return exampleAmReport;
  try {
    const raw = fs.readFileSync(AM_REPORT_PATH, "utf8");
    const parsed = JSON.parse(raw) as AmReport;
    if (Array.isArray(parsed?.board)) return withSensa(parsed);
  } catch {
    // missing or malformed
  }
  return null;
}
