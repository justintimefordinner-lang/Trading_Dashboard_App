# Example-data refresh, step 5: re-scale lib/example.ts to the new closes.
#
# Run after gen-example-market.ps1. Reads quotes.json from -DataDir and rewrites
# lib/example.ts in place:
#
#   Holdings   price, dayChange and the priceHistory tail come from the real closes.
#              The cost basis, gamma walls and covered-call ladder move by the same
#              ratio, so each holding keeps its gain or loss and its ladder stays
#              above cost.
#   Options    each open option keeps its moneyness: the strike moves with the
#              underlying and is rounded to a listed step, the mark follows (corrected
#              for the rounding by its delta), and the entry price keeps its ratio to
#              the mark, so the share of premium captured, every hedge's multiple of
#              cost and the Rollable / Assignment risk / Hold buckets carry over.
#              dayValueChange = side x delta x the real move.
#   Summary    recomputed so equityValue + optionsValue + cryptoValue + cash = totalValue,
#              with cash set from the rule in $CASH_RULE below.
#   Closed     the closed round-trips are rebuilt from the real tape (see $CSP etc.):
#              strike a fixed distance from the close on the day it was opened,
#              premium from Black-Scholes, and the real outcome. A short option whose
#              strike is crossed is bought back at that day's close, the way a wheel
#              trader stops out. ex-l4 and ex-s4 (the closed hedges) are left alone.
#
# It prints a report (buckets, hedge-ladder rungs, totals, closed rows): read it.
# Comments in example.ts that quote numbers are NOT rewritten; fix those by hand.
#
# ASCII only: Windows PowerShell 5.1 reads .ps1 files as ANSI.
param(
  [string]$RepoPath = "",
  [Parameter(Mandatory = $true)][string]$DataDir,
  [Parameter(Mandatory = $true)][string]$AsOf,
  [string]$Today = (Get-Date).ToString("yyyy-MM-dd"), # isoDay(n) in example.ts counts from the day the app runs
  [switch]$DryRun
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $RepoPath) { $RepoPath = (Resolve-Path (Join-Path $here "..\..")).Path }
. (Join-Path $here "common.ps1")
Load-Quotes $DataDir

# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
# Cash per account. freePct: cash is set so free cash (cash less CSP collateral and
# credit-spread width) is that share of the account. freeFlat: collateral plus a flat amount.
$CASH_RULE = @{ ACC = @{ freePct = 0.20 }; IRA = @{ freeFlat = 10000 } }
# Strikes that are not a plain re-scale (VIX lists whole strikes, in 5s higher up).
$STRIKE_OVERRIDE = @{ "ex-h10" = 30; "ex-h11" = 45 }

# Closed trades, by id. Offsets are days from today, as isoDay() counts them. k is the
# strike as a share of the close on the day it was opened; iv prices the premium.
$CSP = @(
  @{ id = "ex-c1"; open = -47; close = -12; exp = -12; k = 0.926; iv = 0.37 },
  @{ id = "ex-c2"; open = -57; close = -19; exp = -12; k = 0.923; iv = 0.37 },
  @{ id = "ex-c3"; open = -77; close = -34; exp = -34; k = 0.924; iv = 0.33 },
  @{ id = "ex-c4"; open = -110; close = -75; exp = -75; k = 0.934; iv = 0.37 },
  @{ id = "ex-c5"; open = -93; close = -69; exp = -62; k = 0.925; iv = 0.41 },
  @{ id = "ex-c6"; open = -85; close = -57; exp = -57; k = 0.916; iv = 0.43 },
  @{ id = "ex-c7"; open = -92; close = -64; exp = -57; k = 0.926; iv = 0.46 },
  @{ id = "ex-c8"; open = -40; close = -6; exp = -6; k = 0.919; iv = 0.35 }
)
$COVERED = @(
  @{ id = "ex-cc1"; open = -42; close = -11; exp = -11; k = 1.085; iv = 0.28 },
  @{ id = "ex-cc2"; open = -48; close = -25; exp = -25; k = 1.056; iv = 0.32 },
  @{ id = "ex-cc3"; open = -82; close = -67; exp = -52; k = 1.077; iv = 0.31 },
  @{ id = "ex-cc4"; open = -34; close = -9; exp = -9; k = 1.073; iv = 0.34 }
)
$LEAP = @(
  @{ id = "ex-l1"; open = -215; close = -90; exp = -66; k = 0.793; iv = 0.50 },
  @{ id = "ex-l2"; open = -179; close = -110; exp = 146; k = 0.792; iv = 0.40 },
  @{ id = "ex-l3"; open = -170; close = -78; exp = 118; k = 0.781; iv = 0.35 }
)
# Credit spreads: ks / kl are the short and long strikes as a share of the close at the open.
$SPREAD = @(
  @{ id = "ex-s1"; open = -52; close = -14; exp = -14; ks = 0.921; kl = 0.861; iv = 0.53 },
  @{ id = "ex-s2"; open = -90; close = -65; exp = -58; ks = 1.068; kl = 1.115; iv = 0.60 },
  @{ id = "ex-s3"; open = -48; close = -21; exp = -21; ks = 0.939; kl = 0.874; iv = 0.55 }
)
$KEEP_CLOSED = @("ex-l4", "ex-s4")

# ---------------------------------------------------------------------------
# Line helpers
# ---------------------------------------------------------------------------
$FIELD_RX = New-Object regex '(\w+): (isoDay\(-?\d+\)|EXAMPLE_EARNINGS\.\w+|"[^"]*"|-?\d+(?:\.\d+)?|true|false|null)'
function Get-Fields([string]$line) {
  $f = @{}
  foreach ($m in $FIELD_RX.Matches($line)) { if (-not $f.ContainsKey($m.Groups[1].Value)) { $f[$m.Groups[1].Value] = $m.Groups[2].Value } }
  return $f
}
function D([string]$s) { return [double]::Parse($s, $script:inv) }
function Set-Field([string]$line, [string]$name, [string]$text) {
  $rx = New-Object regex ("(?<![A-Za-z])" + $name + ": (isoDay\(-?\d+\)|""[^""]*""|[^,}\s]+)")
  if (-not $rx.IsMatch($line)) { throw "field $name not found in: $line" }
  return $rx.Replace($line, ($name + ": " + $text), 1)
}
function Dec-Count([string]$s) { if ($s.Contains(".")) { return $s.Length - $s.IndexOf(".") - 1 } else { return 0 } }
# A greek re-scaled, shown with the decimals it had (one more if it would round to zero).
function Scale-Greek([string]$old, [double]$factor) {
  $dec = Dec-Count $old
  $v = (D $old) * $factor
  $r = [math]::Round($v, $dec, [MidpointRounding]::AwayFromZero)
  if ($r -eq 0 -and $v -ne 0) { $dec++; $r = [math]::Round($v, $dec, [MidpointRounding]::AwayFromZero) }
  return $r.ToString("0." + ("0" * $dec), $script:inv).TrimEnd(".")
}
function Round-Cost([double]$x) {
  if ($x -ge 1000) { $p = [math]::Pow(10, [math]::Floor([math]::Log10($x)) - 1); return [math]::Round($x / $p, 0, [MidpointRounding]::AwayFromZero) * $p } # crypto: two figures
  if ($x -ge 50) { return [math]::Round($x, 0, [MidpointRounding]::AwayFromZero) }
  return [math]::Round($x * 2, 0, [MidpointRounding]::AwayFromZero) / 2
}
function Iso([int]$n) { return "isoDay($n)" }

# The session before -AsOf, on the stock-market calendar (index series carry holiday bars).
$spy = $script:Q.SPY
$iAsOf = Bar-Index "SPY" $AsOf
if ($spy.dates[$iAsOf] -ne $AsOf) { throw "SPY has no bar at $AsOf" }
$PRIOR = $spy.dates[$iAsOf - 1]
function Last-Close([string]$sym) { return Px-At $sym $AsOf }
function Prior-Close([string]$sym) { return Px-At $sym $PRIOR }

$path = Join-Path $RepoPath "lib\example.ts"
$src = [IO.File]::ReadAllText($path, $script:utf8)
$nl = if ($src.Contains("`r`n")) { "`r`n" } else { "`n" }
$lines = [regex]::Split($src, "\r?\n")

# ---------------------------------------------------------------------------
# Pass 1: holdings and open options
# ---------------------------------------------------------------------------
$acct = $null
$accounts = @{}            # name -> @{ equity; crypto; options = list; summary = @{field -> line index}; oldTotal }
$script:eq = $null         # the holding whose follow-on lines (history, gamma, ladder) are being read
$script:prevLadder = 0.0
$report = New-Object System.Collections.Generic.List[string]

$ladderRx = New-Object regex 'targetDte: (\d+), dte: (\d+), strike: ([\d.]+), delta: ([\d.]+), mark: ([\d.]+), premPct: ([\d.]+), annPct: ([\d.]+)'
$ladderEval = [System.Text.RegularExpressions.MatchEvaluator] {
  param($m)
  $e = $script:eq
  $dte = [int]$m.Groups[2].Value
  $k0 = D $m.Groups[3].Value; $delta = D $m.Groups[4].Value; $mark0 = D $m.Groups[5].Value
  $step = Strike-Step $e.price $e.sym
  $k1 = Round-Strike ($k0 * $e.k) $e.price $e.sym
  if ($k0 -gt $e.cost0 -and $k1 -le $e.cost1) { $k1 = [math]::Floor($e.cost1 / $step) * $step + $step } # the ladder stays above cost
  if ($k1 -le $script:prevLadder) { $k1 = $script:prevLadder + $step }                                   # and keeps climbing
  $script:prevLadder = $k1
  $mark1 = [math]::Max([double]0.01, [double]($mark0 * $e.k - $delta * ($k1 - $k0 * $e.k)))
  $mark1 = [math]::Round($mark1, 2, [MidpointRounding]::AwayFromZero)
  $prem = 100 * $mark1 / $e.price
  return ("targetDte: {0}, dte: {1}, strike: {2}, delta: {3}, mark: {4}, premPct: {5}, annPct: {6}" -f $m.Groups[1].Value, $dte, (Num $k1), $m.Groups[4].Value, (Fmt2 $mark1), (Fmt2 $prem), (Num ($prem * 365 / $dte) 0))
}

for ($i = 0; $i -lt $lines.Count; $i++) {
  $line = $lines[$i]
  if ($line -match '^\s*\[(ACC|IRA)\]: \{') {
    $acct = $Matches[1]
    $accounts[$acct] = @{ equity = 0.0; crypto = 0.0; options = (New-Object System.Collections.ArrayList); summary = @{}; old = @{} }
    $script:eq = $null
    continue
  }
  if (-not $acct) { continue }
  if ($line -match '^export const exampleCspFile') { $acct = $null; break }
  if ($line -match '^\s*(totalValue|equityValue|optionsValue|cryptoValue|cash|buyingPower|optionsBuyingPower): (-?[\d.]+),') {
    $accounts[$acct].summary[$Matches[1]] = $i
    $accounts[$acct].old[$Matches[1]] = D $Matches[2]
    continue
  }
  $f = Get-Fields $line

  # --- an open option -------------------------------------------------------
  if ($f.ContainsKey("id") -and $f.ContainsKey("underlyingPrice")) {
    $script:eq = $null
    $id = $f.id.Trim('"'); $sym = $f.symbol.Trim('"')
    $isPut = $f.optionType -eq '"put"'; $isLong = $f.side -eq '"long"'
    $qty = D $f.qty; $delta = D $f.delta
    $s0 = D $f.underlyingPrice; $s1 = Last-Close $sym; $sPrior = Prior-Close $sym
    $k = $s1 / $s0
    $k0 = D $f.strike
    $k1 = if ($STRIKE_OVERRIDE.ContainsKey($id)) { [double]$STRIKE_OVERRIDE[$id] } else { Round-Strike ($k0 * $k) $s1 $sym }
    $mark0 = D $f.mark; $entry0 = D $f.entryPerShare
    $sign = if ($isPut) { 1 } else { -1 }
    $intrinsic = if ($isPut) { [math]::Max([double]0, [double]($k1 - $s1)) } else { [math]::Max([double]0, [double]($s1 - $k1)) }
    $mark1 = $mark0 * $k + ($k1 - $k0 * $k) * [math]::Abs($delta) * $sign
    $mark1 = [math]::Max([double]$mark1, [double]($intrinsic + 0.01))
    $mark1 = [math]::Round($mark1, 2, [MidpointRounding]::AwayFromZero)
    $entry1 = [math]::Round($mark1 * $entry0 / $mark0, 2, [MidpointRounding]::AwayFromZero)
    $breakeven = if ($isPut) { $k1 - $entry1 } else { $k1 + $entry1 }
    $move = [math]::Round($s1, 2) - [math]::Round($sPrior, 2)
    $sideSign = if ($isLong) { 1 } else { -1 }
    $dayValue = $sideSign * $delta * $move * 100 * $qty

    $line = Set-Field $line "strike" (Num $k1)
    $line = Set-Field $line "entryPerShare" (Fmt2 $entry1)
    $line = Set-Field $line "mark" (Fmt2 $mark1)
    $line = Set-Field $line "gamma" (Scale-Greek $f.gamma (1 / $k))
    $line = Set-Field $line "vega" (Scale-Greek $f.vega $k)
    $line = Set-Field $line "theta" (Scale-Greek $f.theta $k)
    $line = Set-Field $line "breakeven" (Fmt2 $breakeven)
    $line = Set-Field $line "underlyingPrice" (Fmt2 $s1)
    $line = Set-Field $line "underlyingChange" (Fmt2 $move)
    $line = Set-Field $line "underlyingClose" (Fmt2 $sPrior)
    $line = Set-Field $line "underlyingLive" (Fmt2 $s1)
    $line = Set-Field $line "dayValueChange" (Fmt1 $dayValue)
    $lines[$i] = $line

    $exp = [int]([regex]::Match($f.expiration, "-?\d+").Value)
    $opened = [int]([regex]::Match($f.openedAt, "-?\d+").Value)
    [void]$accounts[$acct].options.Add(@{ id = $id; sym = $sym; kind = $f.kind.Trim('"'); put = $isPut; long = $isLong; qty = $qty; strike = $k1; strike0 = $k0; entry = $entry1; mark = $mark1; entry0 = $entry0; mark0 = $mark0; delta = $delta; exp = $exp; opened = $opened; spot = $s1; spot0 = $s0 })
    continue
  }

  # --- a holding (stock or crypto) -------------------------------------------
  if ($f.ContainsKey("symbol") -and $f.ContainsKey("avgCost") -and -not $f.ContainsKey("id")) {
    $sym = $f.symbol.Trim('"'); $qty = D $f.qty
    $p0 = D $f.price; $c0 = D $f.avgCost
    $p1 = Last-Close $sym
    $k = $p1 / $p0
    $c1 = Round-Cost ($c0 * $k)
    $line = Set-Field $line "avgCost" (Num $c1)
    if ($f.ContainsKey("dayChange")) {
      $p1 = [math]::Round($p1, 2, [MidpointRounding]::AwayFromZero)
      $line = Set-Field $line "price" (Fmt2 $p1)
      $line = Set-Field $line "dayChange" (Fmt2 ($p1 - [math]::Round((Prior-Close $sym), 2)))
      $accounts[$acct].equity += $qty * $p1
      $script:eq = @{ sym = $sym; k = $k; price = $p1; cost0 = $c0; cost1 = $c1 }
      $script:prevLadder = 0.0
      $report.Add(("holding {0,-6} {1,9} -> {2,9}  cost {3,7} -> {4,7}  ({5:+0.0;-0.0}% vs cost, was {6:+0.0;-0.0}%)" -f $sym, (Fmt2 $p0), (Fmt2 $p1), (Num $c0), (Num $c1), (100 * ($p1 / $c1 - 1)), (100 * ($p0 / $c0 - 1))))
    } else {
      $p1 = [math]::Round($p1, 0, [MidpointRounding]::AwayFromZero)
      $line = Set-Field $line "price" (Num $p1 0)
      $accounts[$acct].crypto += $qty * $p1
      $script:eq = $null
    }
  }
  # --- lines that belong to the holding above: history, gamma walls, ladder ----
  if ($script:eq) {
    $e = $script:eq
    if ($line -match 'priceHistory: \[[^\]]*\]') {
      $o = $script:Q.(Sym-Key $e.sym); $ix = Bar-Index $e.sym $AsOf
      $tail = ($o.closes[($ix - 6)..$ix] | ForEach-Object { Fmt2 $_ }) -join ", "
      $line = [regex]::Replace($line, 'priceHistory: \[[^\]]*\]', "priceHistory: [$tail]")
    }
    $g = [regex]::Match($line, 'gamma: \{ flip: ([\d.]+), callWall: ([\d.]+), putWall: ([\d.]+)')
    if ($g.Success) {
      $flip = Round-Strike ((D $g.Groups[1].Value) * $e.k) $e.price $e.sym
      $cw = Round-Strike ((D $g.Groups[2].Value) * $e.k) $e.price $e.sym
      $pw = Round-Strike ((D $g.Groups[3].Value) * $e.k) $e.price $e.sym
      $line = $line.Replace($g.Value, ("gamma: {{ flip: {0}, callWall: {1}, putWall: {2}" -f (Num $flip), (Num $cw), (Num $pw)))
    }
    if ($ladderRx.IsMatch($line)) { $line = $ladderRx.Replace($line, $ladderEval) }
  }
  $lines[$i] = $line
}

# ---------------------------------------------------------------------------
# Summary totals
# ---------------------------------------------------------------------------
function Committed($opts) {
  $csp = 0.0
  foreach ($o in $opts) { if ($o.kind -eq "csp") { $csp += $o.strike * 100 * $o.qty } }
  $spread = 0.0
  $legs = @($opts | Where-Object { $_.kind -eq "put-spread" -or $_.kind -eq "call-spread" })
  $used = @{}
  foreach ($s in ($legs | Where-Object { -not $_.long })) {
    $l = $legs | Where-Object { $_.long -and $_.sym -eq $s.sym -and $_.put -eq $s.put -and $_.exp -eq $s.exp -and $_.strike -ne $s.strike -and -not $used.ContainsKey($_.id) } | Select-Object -First 1
    if (-not $l) { continue }
    $used[$l.id] = $true
    if ($s.entry - $l.entry -lt 0) { continue } # a debit spread ties up nothing
    $spread += [math]::Abs($s.strike - $l.strike) * 100 * [math]::Min([double]$s.qty, [double]$l.qty)
  }
  return @{ csp = $csp; spread = $spread; total = $csp + $spread }
}
foreach ($name in @("ACC", "IRA")) {
  $a = $accounts[$name]
  $optOld = 0.0; $optNew = 0.0
  foreach ($o in $a.options) {
    $sg = if ($o.long) { 1 } else { -1 }
    $optOld += $sg * $o.mark0 * 100 * $o.qty
    $optNew += $sg * $o.mark * 100 * $o.qty
  }
  $equity = [math]::Round($a.equity, 0, [MidpointRounding]::AwayFromZero)
  $crypto = [math]::Round($a.crypto, 0, [MidpointRounding]::AwayFromZero)
  $options = [math]::Round($optNew, 0, [MidpointRounding]::AwayFromZero)
  $com = Committed $a.options
  $rule = $CASH_RULE[$name]
  if ($rule.ContainsKey("freePct")) { $cash = ($rule.freePct * ($equity + $crypto + $options) + $com.total) / (1 - $rule.freePct) }
  else { $cash = $com.total + $rule.freeFlat }
  $cash = [math]::Round($cash, 0, [MidpointRounding]::AwayFromZero)
  $total = $equity + $options + $crypto + $cash
  $ratio = $total / $a.old.totalValue
  $bp = if ($rule.ContainsKey("freeFlat")) { $a.old.buyingPower } else { [math]::Round($a.old.buyingPower * $ratio / 1000, 0) * 1000 }
  $obp = if ($rule.ContainsKey("freeFlat")) { $a.old.optionsBuyingPower } else { [math]::Round($a.old.optionsBuyingPower * $ratio / 1000, 0) * 1000 }
  $new = @{ totalValue = $total; equityValue = $equity; optionsValue = $options; cryptoValue = $crypto; cash = $cash; buyingPower = $bp; optionsBuyingPower = $obp }
  foreach ($k in $new.Keys) {
    $ix = $a.summary[$k]
    $lines[$ix] = [regex]::Replace($lines[$ix], "(?<=$k`: )-?[\d.]+", (Num $new[$k] 0))
  }
  $a.total = $total; $a.committed = $com
  $report.Add("")
  $report.Add(("{0}: options at the old marks {1:0} (file said {2:0})" -f $name, $optOld, $a.old.optionsValue))
  $report.Add(("{0}: total {1:0} -> {2:0}  equity {3:0}  options {4:0}  crypto {5:0}  cash {6:0}" -f $name, $a.old.totalValue, $total, $equity, $options, $crypto, $cash))
  $report.Add(("{0}: CSP collateral {1:0} + credit-spread width {2:0}; free cash {3:0} = {4:0.0}% of the account; deployed {5:0}" -f $name, $com.csp, $com.spread, ($cash - $com.total), (100 * ($cash - $com.total) / $total), ($total - ($cash - $com.total))))
}

# ---------------------------------------------------------------------------
# Report: CSP buckets (lib/calc.ts cspInsight) and hedge-ladder rungs (lib/hedge-playbook.ts)
# ---------------------------------------------------------------------------
$report.Add("")
foreach ($name in @("ACC", "IRA")) {
  foreach ($o in $accounts[$name].options) {
    if ($o.kind -ne "csp") { continue }
    function Bucket($mark, $strike, $dte, $delta) {
      if ([math]::Abs($delta) -ge 0.5) { return "Assignment risk" }
      $ann = $mark / $strike * 360 / [math]::Max(1, $dte)
      if ($ann -lt 0.25) { return ("Rollable {0:0}%" -f (100 * $ann)) }
      return ("Hold {0:0}%" -f (100 * $ann))
    }
    $b0 = Bucket $o.mark0 $o.strike0 $o.exp $o.delta; $b1 = Bucket $o.mark $o.strike $o.exp $o.delta
    $flag = if (($b0 -replace " .*", "") -ne ($b1 -replace " .*", "")) { "  <-- BUCKET CHANGED" } else { "" }
    $report.Add(("csp {0,-8} {1,-5} K {2,7} -> {3,7}  to-strike {4,5:0.0}% -> {5,5:0.0}%  mark {6,6} entry {7,6}  {8} -> {9}{10}" -f $o.id, $o.sym, (Num $o.strike0), (Num $o.strike), (100 * ($o.spot0 - $o.strike0) / $o.spot0), (100 * ($o.spot - $o.strike) / $o.spot), (Fmt2 $o.mark), (Fmt2 $o.entry), $b0, $b1, $flag))
  }
}
$report.Add("")
foreach ($o in $accounts["ACC"].options) {
  if ($o.kind -eq "csp") { continue }
  $report.Add(("opt {0,-8} {1,-5} {2,-14} K {3,6} -> {4,6}  mark {5,6} -> {6,6}  entry {7,6} -> {8,6}" -f $o.id, $o.sym, $o.kind, (Num $o.strike0), (Num $o.strike), (Fmt2 $o.mark0), (Fmt2 $o.mark), (Fmt2 $o.entry0), (Fmt2 $o.entry)))
}

function Hedge-Lots($opts, [switch]$Old) {
  $HEDGE = @("QQQ", "QQQM", "SMH", "SOXX", "SPY", "IWM", "DIA", "XLK", "VIX")
  $lots = @()
  $h = @($opts | Where-Object { $HEDGE -contains $_.sym })
  $spreadLegs = @($h | Where-Object { ($_.sym -ne "VIX" -and $_.put -and $_.kind -eq "put-spread") -or ($_.sym -eq "VIX" -and -not $_.put -and $_.kind -eq "call-spread") })
  $used = @{}
  foreach ($s in ($spreadLegs | Where-Object { -not $_.long })) {
    $l = $spreadLegs | Where-Object { $_.long -and $_.sym -eq $s.sym -and $_.exp -eq $s.exp -and $_.strike -ne $s.strike -and -not $used.ContainsKey($_.id) } | Select-Object -First 1
    if (-not $l) { continue }
    $used[$l.id] = $true
    $lots += @{ type = $(if ($s.sym -eq "VIX") { "vix" } else { "spread" }); long = $l; short = $s; qty = [math]::Min([double]$l.qty, [double]$s.qty) }
  }
  foreach ($o in ($h | Where-Object { $_.sym -ne "VIX" -and $_.put -and $_.long -and $_.kind -eq "leap-put-hedge" })) { $lots += @{ type = "put"; long = $o; short = $null; qty = $o.qty } }
  $out = @()
  foreach ($r in $lots) {
    $le = if ($Old) { $r.long.entry0 } else { $r.long.entry }; $lm = if ($Old) { $r.long.mark0 } else { $r.long.mark }
    $lk = if ($Old) { $r.long.strike0 } else { $r.long.strike }
    $se = 0.0; $sm = 0.0; $sk = 0.0
    if ($r.short) { $se = if ($Old) { $r.short.entry0 } else { $r.short.entry }; $sm = if ($Old) { $r.short.mark0 } else { $r.short.mark }; $sk = if ($Old) { $r.short.strike0 } else { $r.short.strike } }
    $cost = [math]::Max([double]0, [double]($le - $se)) * 100 * $r.qty
    $value = [math]::Max([double]0, [double]($lm - $sm)) * 100 * $r.qty
    $mult = if ($cost -gt 0) { $value / $cost } else { 0 }
    $dte = $r.long.exp
    $paying = $cost -gt 0 -and $value -ge $cost
    $near = if ($paying) { "Roll it out a month" } else { "Let it expire" }
    $act = "Hold"
    if ($r.type -eq "spread") {
      $width = [math]::Abs($lk - $sk) * 100 * $r.qty
      if ($value -ge 0.8 * $width) { $act = ("Sell all of it ({0:0}% of width)" -f (100 * $value / $width)) }
      elseif ($mult -ge 2) { $act = "Sell half" }
      elseif ($dte -le 10) { $act = $near }
    } elseif ($r.type -eq "put") {
      $tenor = $r.long.exp - $r.long.opened
      if ($tenor -le 21) { $act = "Hold to expiry" }
      elseif ($mult -ge 4) { $act = "Sell down to the last 40%" }
      elseif ($mult -ge 2) { $act = "Sell 30%" }
      elseif ($dte -le 10 -and -not $paying) { $act = $near }
      elseif ($dte -le 30) { $act = "Roll it" }
    } else {
      if ($mult -ge 2) { $act = "Sell half" }
    }
    $label = "{0} {1}{2}" -f $r.long.sym, (Num $lk), $(if ($r.short) { "/" + (Num $sk) } else { "" })
    $out += @{ label = $label; id = $r.long.id; cost = $cost; value = $value; mult = $mult; dte = $dte; act = $act }
  }
  return $out
}
$report.Add("")
$oldLots = Hedge-Lots $accounts["ACC"].options -Old
$newLots = Hedge-Lots $accounts["ACC"].options
$gain = 0.0; $gainOld = 0.0
foreach ($l in $oldLots) { $gainOld += $l.value - $l.cost }
foreach ($l in $newLots) {
  $gain += $l.value - $l.cost
  $was = $oldLots | Where-Object { $_.id -eq $l.id }
  $flag = if (($was.act -replace " \(.*", "") -ne ($l.act -replace " \(.*", "")) { "  <-- RUNG CHANGED" } else { "" }
  $report.Add(("hedge {0,-8} {1,-14} cost {2,6:0} value {3,6:0}  {4:0.00}x  {5,3}d  was [{6}] ({7:0.00}x)  now [{8}]{9}" -f $l.id, $l.label, $l.cost, $l.value, $l.mult, $l.dte, $was.act, $was.mult, $l.act, $flag))
}
$report.Add(("hedges: combined gain {0:0} = {1:0.00}% of the account (was {2:0} = {3:0.00}%)" -f $gain, (100 * $gain / $accounts["ACC"].total), $gainOld, (100 * $gainOld / $accounts["ACC"].old.totalValue)))

# ---------------------------------------------------------------------------
# Pass 2: closed trades, rebuilt from the tape
# ---------------------------------------------------------------------------
function Find-Line([string]$id) {
  for ($j = 0; $j -lt $lines.Count; $j++) { if ($lines[$j].Contains('id: "' + $id + '"')) { return $j } }
  throw "row $id not found"
}
# A short put or call: sold at the open, stopped out at the first close through the strike,
# otherwise bought back on the planned day or left to expire.
function Run-Short([string]$type, [string]$sym, $d, [double]$strike, [double]$strike2 = 0) {
  $dOpen = Day-Add $Today $d.open; $dPlan = Day-Add $Today $d.close; $dExp = Day-Add $Today $d.exp
  $o = $script:Q.(Sym-Key $sym)
  $i0 = Bar-Index $sym $dOpen; $i1 = Bar-Index $sym $dPlan
  $value = {
    param($px, $years)
    $v = Bs-Price $type $px $strike $years $d.iv
    if ($strike2 -gt 0) { $v -= Bs-Price $type $px $strike2 $years $d.iv }
    return $v
  }
  $so = [double]$o.closes[$i0]
  $credit = [math]::Round((& $value $so (($d.exp - $d.open) / 365.0)), 2, [MidpointRounding]::AwayFromZero)
  $closeOff = $d.close; $cost = 0.0; $stopped = $false
  for ($j = $i0 + 1; $j -le $i1; $j++) {
    $px = [double]$o.closes[$j]
    $through = if ($type -eq "put") { $px -lt $strike } else { $px -gt $strike }
    if ($through) {
      $years = [math]::Max(0, (Day-Diff $o.dates[$j] $dExp)) / 365.0
      $cost = (& $value $px $years) + 0.05
      $closeOff = Day-Diff $Today $o.dates[$j]
      $stopped = $true
      break
    }
  }
  # A planned early close always costs something, however far out of the money the option is.
  if (-not $stopped -and $d.close -lt $d.exp) { $cost = [math]::Max([double]0.05, [double](& $value ([double]$o.closes[$i1]) (($d.exp - $d.close) / 365.0))) }
  $cost = [math]::Round($cost, 2, [MidpointRounding]::AwayFromZero)
  return @{ spotOpen = $so; credit = $credit; cost = $cost; closeOff = $closeOff; days = $closeOff - $d.open; stopped = $stopped }
}
function Outcome([double]$pnl, [double]$cost) { if ($cost -eq 0) { return '"expired"' } elseif ($pnl -ge 0) { return '"closed_profit"' } else { return '"closed_loss"' } }

$report.Add("")
foreach ($d in $CSP) {
  $ix = Find-Line $d.id; $f = Get-Fields $lines[$ix]
  $sym = $f.symbol.Trim('"'); $n = D $f.contracts
  $so = Px-At $sym (Day-Add $Today $d.open)
  $strike = Round-Strike ($so * $d.k) $so $sym
  $r = Run-Short "put" $sym $d $strike
  $credit = [math]::Round($r.credit * 100 * $n, 0); $cost = [math]::Round($r.cost * 100 * $n, 0)
  $pnl = $credit - $cost; $coll = $strike * 100 * $n; $roc = $pnl / $coll
  $line = $lines[$ix]
  $line = Set-Field $line "strike" (Num $strike)
  $line = Set-Field $line "expiration" (Iso $d.exp)
  $line = Set-Field $line "openedAt" (Iso $d.open)
  $line = Set-Field $line "closedAt" (Iso $r.closeOff)
  $line = Set-Field $line "creditPerShare" (Num $r.credit)
  $line = Set-Field $line "creditReceived" (Num $credit 0)
  $line = Set-Field $line "costToClose" (Num $cost 0)
  $line = Set-Field $line "realizedPnl" (Num $pnl 0)
  $line = Set-Field $line "outcome" (Outcome $pnl $cost)
  $line = Set-Field $line "daysHeld" (Num $r.days 0)
  $line = Set-Field $line "collateral" (Num $coll 0)
  $line = Set-Field $line "returnOnCollateral" (Num $roc 4)
  $line = Set-Field $line "annualized" (Num ($roc * 365 / $r.days) 3)
  $lines[$ix] = $line
  $report.Add(("closed {0,-7} {1,-5} put  x{2}  spot {3,8:0.00}  K {4,6}  credit {5,6:0.00}  cost {6,6:0.00}  {7,-15} {8,4}d  P/L {9,7:0}{10}" -f $d.id, $sym, $n, $so, (Num $strike), $r.credit, $r.cost, (Outcome $pnl $cost), $r.days, $pnl, $(if ($r.stopped) { "  (stopped out)" } else { "" })))
}
foreach ($d in $COVERED) {
  $ix = Find-Line $d.id; $f = Get-Fields $lines[$ix]
  $sym = $f.symbol.Trim('"'); $n = D $f.contracts
  $so = Px-At $sym (Day-Add $Today $d.open)
  $strike = Round-Strike ($so * $d.k) $so $sym
  $r = Run-Short "call" $sym $d $strike
  $credit = [math]::Round($r.credit * 100 * $n, 0); $cost = [math]::Round($r.cost * 100 * $n, 0)
  $pnl = $credit - $cost; $ron = $pnl / ($strike * 100 * $n)
  $line = $lines[$ix]
  $line = Set-Field $line "strike" (Num $strike)
  $line = Set-Field $line "expiration" (Iso $d.exp)
  $line = Set-Field $line "openedAt" (Iso $d.open)
  $line = Set-Field $line "closedAt" (Iso $r.closeOff)
  $line = Set-Field $line "creditPerShare" (Num $r.credit)
  $line = Set-Field $line "creditReceived" (Num $credit 0)
  $line = Set-Field $line "costToClose" (Num $cost 0)
  $line = Set-Field $line "realizedPnl" (Num $pnl 0)
  $line = Set-Field $line "outcome" (Outcome $pnl $cost)
  $line = Set-Field $line "daysHeld" (Num $r.days 0)
  $line = Set-Field $line "returnOnNotional" (Num $ron 4)
  $line = Set-Field $line "annualized" (Num ($ron * 365 / $r.days) 3)
  $lines[$ix] = $line
  $report.Add(("closed {0,-7} {1,-5} call x{2}  spot {3,8:0.00}  K {4,6}  credit {5,6:0.00}  cost {6,6:0.00}  {7,-15} {8,4}d  P/L {9,7:0}{10}" -f $d.id, $sym, $n, $so, (Num $strike), $r.credit, $r.cost, (Outcome $pnl $cost), $r.days, $pnl, $(if ($r.stopped) { "  (stopped out)" } else { "" })))
}
foreach ($d in $SPREAD) {
  $ix = Find-Line $d.id; $f = Get-Fields $lines[$ix]
  $sym = $f.symbol.Trim('"'); $n = D $f.contracts; $type = $f.optionType.Trim('"')
  $so = Px-At $sym (Day-Add $Today $d.open)
  $ks = Round-Strike ($so * $d.ks) $so $sym; $kl = Round-Strike ($so * $d.kl) $so $sym
  $r = Run-Short $type $sym $d $ks $kl
  $width = [math]::Abs($ks - $kl)
  $open = [math]::Round($r.credit * 100 * $n, 0); $close = [math]::Round($r.cost * 100 * $n, 0)
  $pnl = $open - $close; $risk = [math]::Round(($width - $r.credit) * 100 * $n, 0); $ror = $pnl / $risk
  $line = $lines[$ix]
  $line = Set-Field $line "shortStrike" (Num $ks)
  $line = Set-Field $line "longStrike" (Num $kl)
  $line = Set-Field $line "width" (Num $width)
  $line = Set-Field $line "expiration" (Iso $d.exp)
  $line = Set-Field $line "openedAt" (Iso $d.open)
  $line = Set-Field $line "closedAt" (Iso $r.closeOff)
  $line = Set-Field $line "netCreditPerShare" (Num $r.credit)
  $line = Set-Field $line "netOpen" (Num $open 0)
  $line = Set-Field $line "netClose" (Num $close 0)
  $line = Set-Field $line "realizedPnl" (Num $pnl 0)
  $line = Set-Field $line "maxRisk" (Num $risk 0)
  $line = Set-Field $line "outcome" $(if ($pnl -ge 0) { '"closed_profit"' } else { '"closed_loss"' })
  $line = Set-Field $line "daysHeld" (Num $r.days 0)
  $line = Set-Field $line "returnOnRisk" (Num $ror 3)
  $line = Set-Field $line "annualized" (Num ($ror * 365 / $r.days) 2)
  $lines[$ix] = $line
  $report.Add(("closed {0,-7} {1,-5} {2,-4} spread x{3}  spot {4,8:0.00}  {5}/{6}  credit {7,5:0.00}  close {8,5:0.00}  {9,4}d  P/L {10,7:0}{11}" -f $d.id, $sym, $type, $n, $so, (Num $ks), (Num $kl), $r.credit, $r.cost, $r.days, $pnl, $(if ($r.stopped) { "  (stopped out)" } else { "" })))
}
foreach ($d in $LEAP) {
  $ix = Find-Line $d.id; $f = Get-Fields $lines[$ix]
  $sym = $f.symbol.Trim('"'); $n = D $f.contracts
  $so = Px-At $sym (Day-Add $Today $d.open); $sc = Px-At $sym (Day-Add $Today $d.close)
  $strike = Round-Strike ($so * $d.k) $so $sym
  $entry = [math]::Round((Bs-Price "call" $so $strike (($d.exp - $d.open) / 365.0) $d.iv), 2, [MidpointRounding]::AwayFromZero)
  $exit = [math]::Round((Bs-Price "call" $sc $strike (($d.exp - $d.close) / 365.0) $d.iv), 2, [MidpointRounding]::AwayFromZero)
  $basis = [math]::Round($entry * 100 * $n, 0); $proceeds = [math]::Round($exit * 100 * $n, 0)
  $pnl = $proceeds - $basis; $ret = $pnl / $basis; $days = $d.close - $d.open
  $line = $lines[$ix]
  $line = Set-Field $line "strike" (Num $strike)
  $line = Set-Field $line "expiration" (Iso $d.exp)
  $line = Set-Field $line "openedAt" (Iso $d.open)
  $line = Set-Field $line "closedAt" (Iso $d.close)
  $line = Set-Field $line "entryPerShare" (Num $entry)
  $line = Set-Field $line "costBasis" (Num $basis 0)
  $line = Set-Field $line "proceeds" (Num $proceeds 0)
  $line = Set-Field $line "realizedPnl" (Num $pnl 0)
  $line = Set-Field $line "outcome" $(if ($pnl -ge 0) { '"closed_profit"' } else { '"closed_loss"' })
  $line = Set-Field $line "daysHeld" (Num $days 0)
  $line = Set-Field $line "returnPct" (Num $ret 3)
  $line = Set-Field $line "annualized" (Num ($ret * 365 / $days) 2)
  $lines[$ix] = $line
  $report.Add(("closed {0,-7} {1,-5} LEAP call x{2}  spot {3,8:0.00} -> {4,8:0.00}  K {5,5}  in {6,7:0.00}  out {7,7:0.00}  {8,4}d  P/L {9,7:0}  ({10:+0;-0}%)" -f $d.id, $sym, $n, $so, $sc, (Num $strike), $entry, $exit, $days, $pnl, (100 * $ret)))
}
# Closed stock: bought and sold at the real closes on the row's own days.
for ($j = 0; $j -lt $lines.Count; $j++) {
  if ($lines[$j] -notmatch 'id: "ex-st\d+"') { continue }
  $f = Get-Fields $lines[$j]
  $sym = $f.symbol.Trim('"'); $sh = D $f.shares
  $oOff = [int]([regex]::Match($f.openedAt, "-?\d+").Value); $cOff = [int]([regex]::Match($f.closedAt, "-?\d+").Value)
  $po = [math]::Round((Px-At $sym (Day-Add $Today $oOff)), 2); $pc = [math]::Round((Px-At $sym (Day-Add $Today $cOff)), 2)
  $basis = [math]::Round($sh * $po, 0, [MidpointRounding]::AwayFromZero); $proceeds = [math]::Round($sh * $pc, 0, [MidpointRounding]::AwayFromZero)
  $pnl = $proceeds - $basis; $ret = $pnl / $basis; $days = $cOff - $oOff
  $line = $lines[$j]
  $line = Set-Field $line "avgOpen" (Num $po)
  $line = Set-Field $line "avgClose" (Num $pc)
  $line = Set-Field $line "costBasis" (Num $basis 0)
  $line = Set-Field $line "proceeds" (Num $proceeds 0)
  $line = Set-Field $line "realizedPnl" (Num $pnl 0)
  $line = Set-Field $line "outcome" $(if ($pnl -ge 0) { '"closed_profit"' } else { '"closed_loss"' })
  $line = Set-Field $line "returnPct" (Num $ret 3)
  $line = Set-Field $line "annualized" (Num ($ret * 365 / $days) 2)
  $lines[$j] = $line
  $report.Add(("closed {0,-7} {1,-5} stock x{2}  {3,8:0.00} -> {4,8:0.00}  {5,4}d  P/L {6,7:0}" -f $f.id.Trim('"'), $sym, $sh, $po, $pc, $days, $pnl))
}
$report.Add(("closed rows left as they are: {0}" -f ($KEEP_CLOSED -join ", ")))

$report | ForEach-Object { Write-Host $_ }
if ($DryRun) { Write-Host "`n(dry run: nothing written)"; return }
[IO.File]::WriteAllText($path, ($lines -join $nl), $script:utf8)
Write-Host ("`nwrote {0}" -f $path)
