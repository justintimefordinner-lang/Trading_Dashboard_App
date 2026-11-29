# Example-data refresh, step 3: next earnings date per ticker, from Nasdaq (Zacks).
#
# Writes earnings.json into -OutDir:  { "AAPL": { "date": "2027-01-28", "est": false }, ... }
# When Nasdaq has no upcoming date, the date is estimated from the one on file in
# lib/example-market.ts by adding whole quarters (91 days) until it lands after
# -AsOf, and marked est = true. ETFs (no earnings) are left out.
#
# ASCII only: Windows PowerShell 5.1 reads .ps1 files as ANSI.
# Sends a browser User-Agent plus Origin and Referer of nasdaq.com, nothing else.
param(
  [string]$RepoPath = "",
  [Parameter(Mandatory = $true)][string]$OutDir,
  [Parameter(Mandatory = $true)][string]$AsOf
)
$ErrorActionPreference = "Stop"
if (-not $RepoPath) { $RepoPath = (Resolve-Path (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "..\..")).Path }
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
$inv = [Globalization.CultureInfo]::InvariantCulture
$NO_EARNINGS = @("SMH", "DRAM", "QQQ", "SPY")

$src = [IO.File]::ReadAllText((Join-Path $RepoPath "lib\example-market.ts"), [Text.Encoding]::UTF8)
$block = [regex]::Match($src, "(?s)EXAMPLE_CLOSES[^{]*\{(.*?)\n\};").Groups[1].Value
$tickers = [regex]::Matches($block, "(?m)^\s+([A-Z.\-]+): \[") | ForEach-Object { $_.Groups[1].Value }
$onFile = @{}
$eblock = [regex]::Match($src, "(?s)EXAMPLE_EARNINGS[^{]*\{(.*?)\n\};").Groups[1].Value
foreach ($m in [regex]::Matches($eblock, '(?m)^\s+([A-Z.\-]+): "(\d{4}-\d\d-\d\d)"')) { $onFile[$m.Groups[1].Value] = $m.Groups[2].Value }

$asOfDate = [datetime]::ParseExact($AsOf, "yyyy-MM-dd", $inv)
$out = [ordered]@{}
foreach ($sym in $tickers) {
  if ($NO_EARNINGS -contains $sym) { continue }
  $date = $null
  try {
    $r = Invoke-RestMethod -Uri ("https://api.nasdaq.com/api/analyst/{0}/earnings-date" -f $sym) -UserAgent $UA -TimeoutSec 20 `
      -Headers @{ Accept = "application/json, text/plain, */*"; Origin = "https://www.nasdaq.com"; Referer = "https://www.nasdaq.com/" }
    $ann = [string]$r.data.announcement
    $m = [regex]::Match($ann, ":\s*([A-Z][a-z]{2} \d{1,2}, \d{4})\s*$")
    if ($m.Success) {
      $d = [datetime]::ParseExact($m.Groups[1].Value, "MMM d, yyyy", $inv)
      if ($d -gt $asOfDate) { $date = $d }
    }
  } catch {
    Write-Host ("{0}: request failed ({1})" -f $sym, $_.Exception.Message)
  }
  $est = $false
  if (-not $date) {
    $est = $true
    if ($onFile.ContainsKey($sym)) {
      $d = [datetime]::ParseExact($onFile[$sym], "yyyy-MM-dd", $inv)
      while ($d -le $asOfDate) { $d = $d.AddDays(91) }
      $date = $d
    }
  }
  if ($date) {
    $out[$sym] = @{ date = $date.ToString("yyyy-MM-dd"); est = $est }
    Write-Host ("{0,-6} {1} {2}" -f $sym, $date.ToString("yyyy-MM-dd"), $(if ($est) { "(est.)" } else { "" }))
  } else {
    Write-Host ("{0,-6} no date and nothing on file to estimate from" -f $sym)
  }
  Start-Sleep -Milliseconds 300
}
[IO.File]::WriteAllText((Join-Path $OutDir "earnings.json"), ($out | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
Write-Host ("wrote {0}" -f (Join-Path $OutDir "earnings.json"))
