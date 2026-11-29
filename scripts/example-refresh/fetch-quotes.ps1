# Example-data refresh, step 1: daily closes from Yahoo Finance.
#
# Fetches one year of daily closes for every ticker in EXAMPLE_CLOSES
# (lib/example-market.ts) plus the index, futures and crypto symbols the
# example market readings need. Writes quotes.json into -OutDir:
#   { "AAPL": { "dates": ["2025-11-28", ...], "closes": [278.85, ...] }, ... }
#
# ASCII only: Windows PowerShell 5.1 reads .ps1 files as ANSI.
# Sends nothing but a browser User-Agent.
param(
  [string]$RepoPath = "",
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Range = "1y"
)
$ErrorActionPreference = "Stop"
if (-not $RepoPath) { $RepoPath = (Resolve-Path (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "..\..")).Path }
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

$src = [IO.File]::ReadAllText((Join-Path $RepoPath "lib\example-market.ts"), [Text.Encoding]::UTF8)
$block = [regex]::Match($src, "(?s)EXAMPLE_CLOSES[^{]*\{(.*?)\n\};").Groups[1].Value
$tickers = [regex]::Matches($block, "(?m)^\s+([A-Z.\-]+): \[") | ForEach-Object { $_.Groups[1].Value }
$extras = @("^VIX", "^VIX9D", "^VIX3M", "^VVIX", "^SKEW", "^VXN", "SPY", "QQQ", "ES=F", "NQ=F", "BTC-USD", "ETH-USD")
$all = @($tickers) + $extras | Select-Object -Unique
Write-Host ("{0} example tickers + {1} market symbols" -f $tickers.Count, $extras.Count)

function Get-YahooDaily([string]$sym) {
  $url = "https://query1.finance.yahoo.com/v8/finance/chart/{0}?range={1}&interval=1d" -f [uri]::EscapeDataString($sym), $Range
  for ($try = 1; $try -le 4; $try++) {
    try {
      $r = Invoke-RestMethod -Uri $url -UserAgent $UA -Headers @{ Accept = "application/json" } -TimeoutSec 20
      $res = $r.chart.result[0]
      $off = [int64]$res.meta.gmtoffset
      $ts = $res.timestamp
      $cl = $res.indicators.quote[0].close
      $dates = New-Object System.Collections.Generic.List[string]
      $closes = New-Object System.Collections.Generic.List[double]
      for ($i = 0; $i -lt $ts.Count; $i++) {
        if ($null -eq $cl[$i]) { continue }
        $d = [DateTimeOffset]::FromUnixTimeSeconds([int64]$ts[$i] + $off).UtcDateTime.ToString("yyyy-MM-dd")
        if ($dates.Count -gt 0 -and $dates[$dates.Count - 1] -eq $d) {
          # a live bar duplicating the last daily bar: keep the later one
          $closes[$closes.Count - 1] = [double]$cl[$i]
        } else {
          $dates.Add($d); $closes.Add([double]$cl[$i])
        }
      }
      return @{ dates = $dates.ToArray(); closes = $closes.ToArray() }
    } catch {
      if ($try -eq 4) { throw }
      Start-Sleep -Seconds (2 * $try)
    }
  }
}

$out = [ordered]@{}
foreach ($sym in $all) {
  $q = Get-YahooDaily $sym
  $out[$sym] = $q
  Write-Host ("{0,-8} {1,4} bars  {2}  {3}" -f $sym, $q.dates.Count, $q.dates[$q.dates.Count - 1], $q.closes[$q.closes.Count - 1])
  Start-Sleep -Milliseconds 250
}
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Force $OutDir | Out-Null }
$json = $out | ConvertTo-Json -Depth 5 -Compress
[IO.File]::WriteAllText((Join-Path $OutDir "quotes.json"), $json, (New-Object Text.UTF8Encoding($false)))
Write-Host ("wrote {0}" -f (Join-Path $OutDir "quotes.json"))
