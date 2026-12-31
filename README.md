# Trading Dashboard

A self-hosted **Next.js dashboard** for tracking a stock & options portfolio — holdings,
open option positions (cash-secured puts, covered calls, LEAPs, spreads), closed-trade
history, P&L, research signals, and market context (VIX, breadth). **Read-only:** it
displays data, it never places trades.

The app reads its data from local JSON files in `data/`, which are written by a companion
data bridge. Out of the box — with no data and no bridge — it runs in **example mode** on a
built-in demo dataset, so you can explore the whole UI immediately.

## Features

- **Overview** — total value, buying power, day change, and a value-history chart
- **Holdings** — equities and crypto with cost basis and live-ish marks
- **Options** — positions grouped by strategy (CSP, covered call, LEAP, spread), with
  Greeks, breakevens, and chance-of-profit
- **Closed trades** — realized round-trips per strategy bucket
- **Research & screeners** — approved-stock research signals and a CSP candidate screener
- **Taxes** — open losses that could still be booked this year with wash-sale checks, and scored approved names well off their highs (a card on Research; needs the bridge's `fundamentals.py`)
- **Market context** — VIX regime guide, and the morning briefing (a card on Research)
- **Hedge Desk** — a standing index-put program read against the selected account, on its own
  tab. A four-setting dial (Calm, Uneasy, Stressed, Crisis) set from VXN, VIX, the VIX curve and
  the drawdown, where at least two of the four must agree; this quarter's insurance budget with
  the 5% yearly cap and the 3% limit on the hedge book; the standard hedge for the setting with
  its strikes and skip line in dollars (priced from the QQQ and SMH put chains when the bridge
  writes `data/hedge-desk.json`, or from Sensa Market once connected); the cash-in ladder over the index puts, put spreads and VIX
  call spreads already owned; real exposure (shares, LEAPS and sold puts as stock) against its
  ceiling; and the playbook's routine, which runs by itself three times each weekday (before the
  open, at midday and about twenty minutes after the close) and writes the daily log (a timer in the dashboard process, started from
  `instrumentation.ts`). Read-only: it places and gates nothing. An index put bought five months out or more is
  treated as a long-dated hedge beside the playbook: it is listed with its own exit (the whole lot at 2.5× its
  cost, or 60 days before expiry) and is left out of the playbook's budget and its 3% limit.
  It is laid out in tabs (brief and dial, positions and account, open hedges, market data, daily
  log, rules). Simulate previews the budget, the plan and the ceiling on any of the four settings.
  An account's high-water mark and the two VIX futures can be set by hand, and a daily log keeps one
  line per day with a note for what was bought and sold. A "How I'm positioned" card sets the cash reserve against
  the VXN cash guide beside the hedges' worth and cost, and draws it as a picture to save
- **Chart a Ticker** — on-demand 2-year daily chart for any symbol: candles, Bollinger Bands,
  50/200-day SMA with golden/death cross markers, MACD and RSI panes, plus call/put walls (any
  ticker with Sensa Market connected; names you hold without it). Bars come from Sensa Market when connected,
  else Yahoo Finance, via the app's own `/api/chart` route. Hold any
  ticker anywhere in the app for 1.8 seconds to open it there
- **Sensa Market connection** — optional, in Settings, the same paste flow as the Schwab one: start a
  sign-in, approve it in your browser, paste back the address it lands on. The dashboard then calls
  Sensa Market's MCP server itself (plain HTTPS, no model) about every 15 minutes in market hours for the
  QQQ and SMH put chains and the VIX curve the Hedge Desk prices from. The token is kept beside the Schwab
  credentials in the bridge state folder, never in `data/`, and is never sent to the browser. Once connected
  it also supplies, hourly in market hours and once after each close (`data/sensa-market.json`): dealer gamma
  (flip, call wall, put wall, max pain) and IV rank for the approved list and everything held, in place of
  the bridge's own estimates on the Morning Brief, Stocks and charts; each name's options flow and dark-pool
  totals on the Brief; next earnings dates, folded into `data/earnings.json` for the bridge's earnings gates;
  SPX dealer positioning, fear and greed and net option premium on the VIX page; live VXN; and chart bars
  (Yahoo remains the fallback). When the bridge stops writing because the Schwab sign-in lapsed, VIX, VXN,
  Research prices and the Hedge Desk's chains carry on from Sensa and each page says so
- **Company check** — optional, with your own Forecaster account connected in Settings (same paste flow): type a
  ticker for its share price with sales, net income, free cash flow and P/E drawn over it (10 years), the same by
  year, cash, debt and
  Forecaster's fair value by method against the latest close. One company at a time, only when you ask; answers
  are kept in memory for a few hours and never written to disk
- **Sensa Market links** — outbound links (new tab, no login, nothing fetched) into
  sensamarket.com: the charted name's overview, chains, Greeks, open interest, flow and CSP
  builder on Chart a Ticker and on each Quant pick; the site's screener, sector heat map,
  option flow and insider pages from Research, the Brief and the VIX page
- **Quant CSP scan** — the wheel study's rule over the approved list, the portfolio hedge, and
  two reads shown as information rather than rules: each pick's IV (the 4% target already
  demands 50%+) and the name's daily/weekly EMA clouds (gating on green cost 15 points a year
  in the backtest)
- **Portfolio risk** — sector concentration against a per-sector cap, across every account.
  Sectors come from the bridge's `data/sectors.json` (Yahoo Finance — Schwab's API has none);
  correct any by hand under its `overrides` map
- **Combined View** — Settings → Combine views picks which linked accounts to merge; a
  "Combined View" entry then appears in the account switcher, summing balances, holdings,
  positions and value history across them
- **Example mode** — a full, self-consistent demo dataset so the app is presentable
  without exposing (or even having) real data

## Getting started

### Prerequisites
- **Node.js 20+** and npm

### Install & run
```bash
npm install
npm run dev      # dev server at http://localhost:3000
```
The dev server binds `0.0.0.0`, so you can also reach it from other devices on your
network at `http://<your-machine-ip>:3000`.

For a production build:
```bash
npm run build
npm run start    # serves the optimized build on port 3000
```

With no `data/` files present, every view renders the **example dataset** — nothing to
configure to look around.

## Data: example vs. live

The app loads a portfolio snapshot in this order:

1. **Example mode** (a UI toggle) → the built-in demo dataset in `lib/example.ts`
2. Otherwise → `data/snapshot.json` (and the other `data/*.json` files)
3. If those are missing/unreadable → it falls back to the example dataset

Everything in `data/*.json` is **gitignored** — real portfolio data never gets committed.
To feed the dashboard live data, run the companion bridge, which writes those JSON files:

> **Data bridge:** [`Schwab_Bridge_Public`](https://github.com/justintimefordinner-lang/Schwab_Bridge_Public)
> — a small read-only Python bridge that pulls from a Charles Schwab account and writes the
> `data/*.json` this app reads. Point its `APP_DATA_DIR` at this project's `data/` folder.

Connect your Schwab account right from the app: open **Settings → Schwab connection** to enter
your App Key/Secret (first run) and do the weekly re-login — no CLI needed. The app is write-only
toward the bridge: it deposits credentials and the pasted login URL and never reads the bridge's
secrets back.

## Deployment (optional)

It runs anywhere Node runs, including a Raspberry Pi. A simple pattern is to run
`npm run start` under a process manager (e.g. a `systemd` service) so it auto-starts on
boot, with the bridge running alongside it writing fresh data on an interval.

## Tech stack

- [Next.js 16](https://nextjs.org) (App Router) · React 19 · TypeScript
- Tailwind CSS v4
- File-based data (no database) — the `data/*.json` snapshot is the single source of truth

## Notes

- This is a personal-use dashboard, not investment advice. Data can be delayed or
  incomplete; verify anything before acting on it.
- No secrets or credentials live in this repo — the app only ever *reads* local JSON. All
  brokerage access is isolated in the separate bridge project.
- **Commit-time secret guard:** a dependency-free `.githooks/pre-commit` (plus a gitleaks
  `.pre-commit-config.yaml`) blocks accidental commits of credential files or secret-looking
  values. After cloning, enable it with `git config core.hooksPath .githooks`.
