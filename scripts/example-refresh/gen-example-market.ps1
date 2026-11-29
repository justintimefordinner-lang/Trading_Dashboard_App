# Example-data refresh, step 4: regenerate lib/example-market.ts.
#
# Reads quotes.json (fetch-quotes.ps1), breadth.json (calc-breadth.ps1) and
# earnings.json (fetch-earnings.ps1) from -DataDir and rewrites the data blocks of
# lib/example-market.ts in place: EXAMPLE_AS_OF, EXAMPLE_CLOSES (the last 63 closes
# per ticker), EXAMPLE_EARNINGS and EXAMPLE_MARKET. The header comment and the
# helper functions at the bottom of the file are kept as they are.
#
# ASCII only: Windows PowerShell 5.1 reads .ps1 files as ANSI.
param(
  [string]$RepoPath = "",
  [Parameter(Mandatory = $true)][string]$DataDir,
  [Parameter(Mandatory = $true)][string]$AsOf,
  [int]$Days = 63
)
$ErrorActionPreference = "Stop"
if (-not $RepoPath) { $RepoPath = (Resolve-Path (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "..\..")).Path }
$inv = [Globalization.CultureInfo]::InvariantCulture
$utf8 = New-Object Text.UTF8Encoding($false)
$path = Join-Path $RepoPath "lib\example-market.ts"
$src = [IO.File]::ReadAllText($path, $utf8)
$nl = if ($src.Contains("`r`n")) { "`r`n" } else { "`n" }

$q = Get-Content (Join-Path $DataDir "quotes.json") -Raw | ConvertFrom-Json
$breadth = Get-Content (Join-Path $DataDir "breadth.json") -Raw | ConvertFrom-Json
$earn = Get-Content (Join-Path $DataDir "earnings.json") -Raw | ConvertFrom-Json
if ($breadth.asOf -ne $AsOf) { throw "breadth.json is for $($breadth.asOf), not $AsOf" }

function Num([double]$x, [int]$dec = 2) { return [math]::Round($x, $dec).ToString("0." + ("#" * $dec), $inv) }
# Closes up to and including -AsOf.
function Upto([string]$sym) {
  $o = $q.$sym
  if (-not $o) { throw "no quotes for $sym" }
  $n = 0
  for ($i = 0; $i -lt $o.dates.Count; $i++) { if ($o.dates[$i] -le $AsOf) { $n = $i + 1 } }
  return @{ dates = $o.dates[0..($n - 1)]; closes = $o.closes[0..($n - 1)] }
}
function LastAt([string]$sym) {
  $u = Upto $sym
  if ($u.dates[$u.dates.Count - 1] -ne $AsOf) { throw "$sym has no bar at $AsOf (last is $($u.dates[$u.dates.Count - 1]))" }
  return [double]$u.closes[$u.closes.Count - 1]
}
function DayPct([string]$sym) {
  $u = Upto $sym
  $c = $u.closes
  return ($c[$c.Count - 1] / $c[$c.Count - 2] - 1) * 100
}
# Close-to-close realized volatility over the last n returns, annualized, in percent (sample deviation).
function RealVol([string]$sym, [int]$n) {
  $c = (Upto $sym).closes
  $r = @()
  for ($i = $c.Count - $n; $i -lt $c.Count; $i++) { $r += [math]::Log($c[$i] / $c[$i - 1]) }
  $m = ($r | Measure-Object -Average).Average
  $ss = 0.0
  foreach ($x in $r) { $ss += ($x - $m) * ($x - $m) }
  return [math]::Sqrt($ss / ($n - 1)) * [math]::Sqrt(252) * 100
}

# --- EXAMPLE_CLOSES, in the file's own ticker order -------------------------
$block = [regex]::Match($src, "(?s)EXAMPLE_CLOSES[^{]*\{(.*?)\n\};").Groups[1].Value
$tickers = [regex]::Matches($block, "(?m)^\s+([A-Z.\-]+): \[") | ForEach-Object { $_.Groups[1].Value }
$closeLines = @()
foreach ($sym in $tickers) {
  $u = Upto $sym
  if ($u.dates[$u.dates.Count - 1] -ne $AsOf) { throw "$sym has no bar at $AsOf" }
  $tail = $u.closes | Select-Object -Last $Days
  $closeLines += "  {0}: [{1}]," -f $sym, (($tail | ForEach-Object { Num $_ }) -join ", ")
}

# --- EXAMPLE_EARNINGS: announced dates first, then the estimates ------------
$known = @(); $est = @()
foreach ($sym in $tickers) {
  $e = $earn.$sym
  if (-not $e) { continue }
  if ($e.est) { $est += '  {0}: "{1}", // est., not yet announced' -f $sym, $e.date }
  else { $known += '  {0}: "{1}",' -f $sym, $e.date }
}

# --- EXAMPLE_MARKET ----------------------------------------------------------
$weekly = ($breadth.weekly | ForEach-Object { Num $_ 1 }) -join ", "
$market = @(
  "  vix: $(Num (LastAt '^VIX')),",
  "  vix9d: $(Num (LastAt '^VIX9D')),",
  "  vix3m: $(Num (LastAt '^VIX3M')),",
  "  vvix: $(Num (LastAt '^VVIX')),",
  "  skew: $(Num (LastAt '^SKEW')),",
  "  vxn: $(Num (LastAt '^VXN')),",
  "  realizedVol20: $(Num (RealVol 'SPY' 20) 1), // SPY, close-to-close, annualized %",
  "  realizedVol30: $(Num (RealVol 'SPY' 30) 1),",
  "  s5fi: $(Num $breadth.s5fi 1),",
  "  s5fiWeekly: [$weekly], // weekly closes, oldest first",
  "  s5fiSlopeWk: $(Num $breadth.slope), // least-squares points/week over the last 6 weekly closes (the bridge's definition)",
  "  esPct: $(Num (DayPct 'ES=F')), // S&P 500 futures, last session",
  "  nqPct: $(Num (DayPct 'NQ=F')),",
  "  btc: $(Num (LastAt 'BTC-USD') 0),",
  "  eth: $(Num (LastAt 'ETH-USD') 0),"
)

function ReplaceBlock([string]$text, [string]$name, [string[]]$lines) {
  $rx = New-Object regex ("(?s)(export const " + $name + "[^{]*\{)(.*?)(\r?\n\};)")
  if (-not $rx.IsMatch($text)) { throw "block $name not found" }
  $body = $nl + ($lines -join $nl)
  return $rx.Replace($text, { param($m) $m.Groups[1].Value + $body + $m.Groups[3].Value }, 1)
}
$out = $src
$out = [regex]::Replace($out, 'export const EXAMPLE_AS_OF = "[^"]*";', ('export const EXAMPLE_AS_OF = "{0}";' -f $AsOf))
$out = [regex]::Replace($out, '\(\d+ names priced\)', ('({0} names priced)' -f $breadth.priced))
$out = ReplaceBlock $out "EXAMPLE_CLOSES" $closeLines
$out = ReplaceBlock $out "EXAMPLE_EARNINGS" ($known + $est)
$out = ReplaceBlock $out "EXAMPLE_MARKET" $market
[IO.File]::WriteAllText($path, $out, $utf8)
Write-Host ("wrote {0}: {1} tickers x {2} closes at {3}" -f $path, $tickers.Count, $Days, $AsOf)
$market | ForEach-Object { Write-Host $_ }
