import { Suspense } from "react";
import Link from "next/link";
import { BackLink, Card, PageHeader } from "@/components/ui";
import { CompanyCheckView } from "@/components/CompanyCheckView";
import { isExampleMode } from "@/lib/example-mode";
import { companyCheck, TICKER } from "@/lib/forecaster";

export const dynamic = "force-dynamic";

function Message({ children }: { children: React.ReactNode }) {
  return <Card className="mt-4 px-4 py-4 text-sm leading-relaxed text-muted">{children}</Card>;
}

async function Result({ symbol }: { symbol: string }) {
  const r = await companyCheck(symbol);
  if (r.kind === "ok") return <CompanyCheckView c={r.data} />;
  if (r.kind === "signed-out")
    return (
      <Message>
        This page needs your own Forecaster account.{" "}
        <Link href="/settings" className="font-medium text-emerald-300 underline">
          Connect it in Settings
        </Link>{" "}
        under Forecaster connection, then come back.
      </Message>
    );
  if (r.kind === "unknown") return <Message>Forecaster does not know the ticker {symbol}. It cannot search by company name.</Message>;
  if (r.kind === "none") return <Message>{r.name} has no company financials. That is normal for ETFs, indexes and very new listings.</Message>;
  return <Message>Could not load {symbol}: {r.message}</Message>;
}

// Company check: the figures to look at before owning a stock, for one ticker.
export default async function CompanyPage({ searchParams }: { searchParams: Promise<{ symbol?: string | string[] }> }) {
  const raw = (await searchParams).symbol;
  const typed = (typeof raw === "string" ? raw : "").trim().toUpperCase();
  const valid = TICKER.test(typed);
  const example = await isExampleMode();

  return (
    <main className="px-4 pb-6">
      <PageHeader title="Company check" subtitle="Sales · profit · cash · debt · fair value" right={<BackLink />} />
      {example ? (
        <Message>Company check uses your own Forecaster account, so it is not part of the example data.</Message>
      ) : (
        <>
          <form action="/company" className="mt-4 flex gap-2">
            <input
              name="symbol"
              defaultValue={typed}
              key={typed}
              placeholder="Ticker, such as GOOGL"
              aria-label="Ticker"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-xl border border-border bg-surface-2 px-3 py-2 text-base text-text placeholder:text-muted/60 outline-none ring-violet-400/40 focus:ring-2"
            />
            <button type="submit" className="rounded-xl bg-violet-500/15 px-4 text-sm font-medium text-violet-300 ring-1 ring-inset ring-violet-500/30 active:bg-violet-500/25">
              Check
            </button>
          </form>
          {valid ? (
            <Suspense key={typed} fallback={<Message>Asking Forecaster about {typed}…</Message>}>
              <Result symbol={typed} />
            </Suspense>
          ) : (
            <Message>{typed ? "That does not look like a ticker." : "Type a ticker to see its sales, net income, free cash flow, P/E, cash, debt and calculated value."}</Message>
          )}
        </>
      )}
    </main>
  );
}
