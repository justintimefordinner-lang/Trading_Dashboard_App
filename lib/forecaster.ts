// One company's figures from Forecaster, for the Company check page.
//
// Fetched only when someone asks for a ticker, and held in memory for a few hours:
// Forecaster's terms are for personal use, so nothing is written to disk and there
// is no sweep over a list. Server-only.
import { FORECASTER_MCP_URL, forecasterAccessToken } from "./forecaster-auth";
import { SensaMcp, SensaRefused, type Row } from "./sensa-mcp";

export interface PeriodFigures {
  label: string; // "2025", or "Last 12 mo"
  end: string;
  sales: number | null;
  netIncome: number | null;
  operatingIncome: number | null;
  freeCashFlow: number | null;
}
export interface FairMethod {
  name: string;
  value: number | null;
  used: boolean;
  note: string | null;
}
export interface CompanyCheck {
  symbol: string;
  name: string;
  sector: string | null;
  priceCurrency: string;
  reportCurrency: string;
  price: number | null; // the last close Forecaster holds
  marketCap: number | null;
  years: PeriodFigures[]; // oldest first
  ttm: PeriodFigures | null;
  pe: number | null; // trailing 12 months
  peForward: number | null; // analysts' consensus
  peHistory: { label: string; pe: number | null }[];
  /** P/E on operating profit after the company's own tax rate; set only when the plain P/E leans on other income. */
  pePlain: number | null;
  otherIncomeShare: number | null; // share of 12-month pre-tax profit from outside operations
  cash: number | null;
  debt: number | null;
  balanceDate: string | null;
  fairValue: number | null;
  methods: FairMethod[];
  zscore: number | null;
  fscore: number | null;
  mscore: number | null;
  fetchedAt: string;
}
export type CheckResult = { kind: "ok"; data: CompanyCheck } | { kind: "signed-out" } | { kind: "unknown" } | { kind: "none"; name: string } | { kind: "error"; message: string };

export const TICKER = /^[A-Z0-9^][A-Z0-9.\-]{0,14}$/;
const KEEP_MS = 6 * 3600_000;
const KEEP_MAX = 60;
const cache = new Map<string, { at: number; data: CompanyCheck }>();

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});

/** The JSON a tool answered with, whether it came as text or as structured content. */
function payload(result: Row, name: string): unknown {
  const text = (Array.isArray(result.content) ? (result.content as Row[]) : []).find((p) => p?.type === "text")?.text;
  if (result.isError) throw new Error(typeof text === "string" && text ? text.slice(0, 240) : `${name} failed at Forecaster.`);
  if (typeof text === "string") {
    try {
      return JSON.parse(text);
    } catch {
      /* fall through to the structured copy */
    }
  }
  return result.structuredContent ?? null;
}

function list(value: unknown): Row[] {
  if (Array.isArray(value)) return value as Row[];
  // Structured content has to be an object, so a list may arrive inside one.
  const inner = Object.values(obj(value)).find(Array.isArray);
  return (inner as Row[] | undefined) ?? [];
}

const sum = (rows: Row[], key: string): number | null => {
  if (rows.length !== 4) return null;
  let total = 0;
  for (const r of rows) {
    const v = num(r[key]);
    if (v == null) return null;
    total += v;
  }
  return total;
};

/** Four quarters that really are the last year, not four rows with a hole in them. */
function lastFour(rows: Row[]): Row[] {
  const four = rows.slice(0, 4);
  if (four.length < 4) return [];
  const days = (Date.parse(String(four[0].date)) - Date.parse(String(four[3].date))) / 86_400_000;
  return days > 250 && days < 300 ? four : [];
}

async function load(symbol: string, token: string): Promise<CheckResult> {
  const mcp = new SensaMcp(token, FORECASTER_MCP_URL, "Forecaster");
  await mcp.open();
  const ask = async (name: string, args: Row) => payload(await mcp.callRaw(name, args), name);

  const matches = list(await ask("resolve_symbol", { symbol }));
  const id = matches.find((m) => str(m.objectID)?.toUpperCase() === symbol) ?? matches[0];
  const ticker = str(id?.objectID);
  if (!id || !ticker) return { kind: "unknown" };
  const name = str(id.name) ?? ticker;
  if (id.hasFundamentals === false) return { kind: "none", name };

  const statement = async (which: string, period: string, limit: number) => list(await ask("get_financial_statements", { symbol: ticker, statement: which, period, limit }));
  const [ranking, ratios, income, cashFlow, incomeQ, cashFlowQ, balanceQ] = await Promise.all([
    ask("get_ranking_metrics", { symbol: ticker, exchangeShortName: id.exchangeShortName }),
    // A recent listing can have statements and no ratios yet; the page copes without them.
    ask("get_stock_ratios", { symbol: ticker, groups: ["valuation", "forwardValuation"], limit: 6 }).catch((err) => {
      if (err instanceof SensaRefused) throw err;
      return null;
    }),
    statement("income", "annual", 5),
    statement("cash_flow", "annual", 5),
    statement("income", "quarter", 4),
    statement("cash_flow", "quarter", 4),
    statement("balance_sheet", "quarter", 1),
  ]);
  if (!income.length && !incomeQ.length) return { kind: "none", name };

  const m = obj(obj(ranking).metrics);
  const fcfByEnd = new Map(cashFlow.map((r) => [String(r.date), num(r.freeCashFlow)]));
  const years: PeriodFigures[] = income
    .map((r) => ({
      label: String(r.calendarYear ?? String(r.date).slice(0, 4)),
      end: String(r.date),
      sales: num(r.revenue),
      netIncome: num(r.netIncome),
      operatingIncome: num(r.operatingIncome),
      freeCashFlow: fcfByEnd.get(String(r.date)) ?? null,
    }))
    .reverse();

  const iq = lastFour(incomeQ);
  const cq = lastFour(cashFlowQ);
  const ttm: PeriodFigures | null = iq.length
    ? {
        label: "Last 12 mo",
        end: String(iq[0].date),
        sales: sum(iq, "revenue"),
        netIncome: sum(iq, "netIncome"),
        operatingIncome: sum(iq, "operatingIncome"),
        freeCashFlow: cq.length && cq[0].date === iq[0].date ? sum(cq, "freeCashFlow") : null,
      }
    : null;

  const valuation = list(obj(obj(ratios).valuation).annual);
  const current = valuation.find((r) => r.isTTM === true) ?? null;
  const forward = obj(obj(obj(ratios).forwardValuation).annual);
  const pe = num(current?.priceEarningsRatio);

  // Gains on investments count in net income and make the P/E look low. When more
  // than a tenth of pre-tax profit comes from outside the business, also give the
  // P/E on operating profit taxed at the company's own rate. As a ratio of two
  // profits it needs no currency conversion.
  const pretax = sum(iq, "incomeBeforeTax");
  const tax = sum(iq, "incomeTaxExpense");
  const op = ttm?.operatingIncome ?? null;
  const net = ttm?.netIncome ?? null;
  let otherIncomeShare: number | null = null;
  let pePlain: number | null = null;
  if (pretax && pretax > 0 && op != null && tax != null) {
    otherIncomeShare = (pretax - op) / pretax;
    const afterTax = op * (1 - Math.min(0.5, Math.max(0, tax / pretax)));
    if (otherIncomeShare > 0.1 && pe != null && pe > 0 && net && net > 0 && afterTax > 0) pePlain = (pe * net) / afterTax;
  }

  const rawMethods = obj(ranking).fairValueMethods;
  const balance = balanceQ[0] ?? {};
  const data: CompanyCheck = {
    symbol: ticker,
    name,
    sector: str(m.sector),
    priceCurrency: str(m.currency) ?? str(id.currency) ?? "USD",
    reportCurrency: str(income[0]?.reportedCurrency) ?? str(incomeQ[0]?.reportedCurrency) ?? "USD",
    price: num(m.yesterdayClose),
    marketCap: num(m.marketCap),
    years,
    ttm,
    pe,
    peForward: num(forward.priceEarningsForwardRatio),
    peHistory: valuation.filter((r) => r.isTTM !== true).map((r) => ({ label: String(r.fiscalYear ?? String(r.date).slice(0, 4)), pe: num(r.priceEarningsRatio) })),
    pePlain,
    otherIncomeShare,
    cash: num(balance.cashAndShortTermInvestments),
    debt: num(balance.totalDebt),
    balanceDate: str(balance.date),
    fairValue: num(m.averageFairValue),
    methods: (Array.isArray(rawMethods) ? (rawMethods as Row[]) : []).map((f) => ({
      name: str(f.name) ?? String(f.method),
      value: num(f.fairValue),
      used: f.includedInAverage === true,
      note: f.applicable === false ? "Does not apply" : f.tooHigh === true ? "Too high, left out" : null,
    })),
    zscore: num(m.zscore),
    fscore: num(m.fscore),
    mscore: num(m.mscore),
    fetchedAt: new Date().toISOString(),
  };
  return { kind: "ok", data };
}

export async function companyCheck(symbol: string): Promise<CheckResult> {
  try {
    // Read the sign-in first: after a disconnect nothing cached may be shown.
    const token = await forecasterAccessToken();
    if (!token) return { kind: "signed-out" };
    const hit = cache.get(symbol);
    if (hit && Date.now() - hit.at < KEEP_MS) return { kind: "ok", data: hit.data };
    let result: CheckResult;
    try {
      result = await load(symbol, token);
    } catch (err) {
      if (!(err instanceof SensaRefused)) throw err;
      const renewed = await forecasterAccessToken(true);
      if (!renewed) return { kind: "signed-out" };
      result = await load(symbol, renewed);
    }
    if (result.kind === "ok") {
      cache.delete(symbol);
      cache.set(symbol, { at: Date.now(), data: result.data });
      if (cache.size > KEEP_MAX) cache.delete(cache.keys().next().value as string);
    }
    return result;
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : "Forecaster did not answer." };
  }
}
