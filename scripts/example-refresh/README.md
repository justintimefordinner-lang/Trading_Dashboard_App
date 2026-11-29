# Refreshing the Example-mode dataset

Everything Example mode shows derives from `lib/example-market.ts` (generated: real
daily closes, the volatility readings, breadth and earnings dates at one close) and
`lib/example.ts` (the positions, re-scaled to those closes). These scripts move both
to the latest close. They are Windows PowerShell 5.1 scripts and need nothing else
installed. They send no personal details: a browser User-Agent to Yahoo, plus
Origin and Referer of nasdaq.com to Nasdaq.

Pick a scratch folder for the downloaded data (`$data`) and the close to refresh to
(`$asOf`, the last trading day), then run in this order from the repo root:

```powershell
$data = "$env:TEMP\example-refresh"; $asOf = "2026-11-27"
.\scripts\example-refresh\fetch-quotes.ps1   -OutDir $data                 # 1. closes, VIX family, futures, crypto
.\scripts\example-refresh\fetch-breadth.ps1  -OutDir $data                 # 2. ~500 S&P names, about 4 minutes
.\scripts\example-refresh\calc-breadth.ps1   -OutDir $data -AsOf $asOf     #    S5FI, 8 weekly closes, slope
.\scripts\example-refresh\fetch-earnings.ps1 -OutDir $data -AsOf $asOf     # 3. next earnings dates (estimates marked)
.\scripts\example-refresh\gen-example-market.ps1 -DataDir $data -AsOf $asOf   # 4. rewrites lib/example-market.ts
.\scripts\example-refresh\refresh-example.ps1    -DataDir $data -AsOf $asOf -DryRun   # 5. read the report first
.\scripts\example-refresh\refresh-example.ps1    -DataDir $data -AsOf $asOf
```

Then, by hand:

6. Set `EXAMPLE_QQQ` in `lib/hedge-desk.ts` to QQQ's close on that date (it is in
   `quotes.json`) and update the date in the comment above it.
7. Fix the comments in `lib/example.ts` that quote numbers (the deployed and
   collateral totals above the first summary, the SOFI cost basis, the hedge-book
   block with its strikes, the Roth IRA collateral) and the two trade notes in
   `lib/example-hedge.ts` (`exampleHedgeLog`).

## What to read in the step 5 report

- `csp` lines: each cash-secured put's bucket before and after. `BUCKET CHANGED`
  means a put left the story its comment tells (Rollable / Assignment risk / Hold).
- `hedge` lines: each hedge's rung on the cash-in ladder before and after
  (`RUNG CHANGED`), and the combined gain, which should stay a little over 2.5% of
  the account so the account-level exit fires.
- The totals: free cash near 20% in the main account, and the four buckets adding
  up to `totalValue` in both.
- `closed` lines: the closed round-trips are rebuilt from the real tape, so a big
  move in one ticker can make a row absurd (a huge win, or a put run over by an
  overnight gap). When that happens, move the row's dates in the tables at the top
  of `refresh-example.ps1` or swap its ticker in `lib/example.ts`. A put sold 7.5%
  under the close only "works" in a window where the stock never closed under that
  strike, so after a selloff the winning windows are the earlier ones.

## Gotchas

- Windows PowerShell 5.1 reads `.ps1` files as ANSI: keep the scripts ASCII-only
  (no em dashes or arrows), or they stop parsing.
- A hashtable key that matches a property name shadows it (`$t.Keys` returns the
  entry for the ticker KEYS), and variable names are case-insensitive (`$cash` and
  `$CASH` are one variable).
- `[math]::Max(0, $x)` with a literal `0` rounds `$x` to an integer. Cast to double.
- Yahoo's index series carry bars on market holidays; the scripts take the prior
  session from SPY's calendar.
