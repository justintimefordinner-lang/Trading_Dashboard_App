# Example-data refresh, step 2: S&P 500 breadth (S5FI).
#
# Fetches one year of daily closes for every name in scripts/sp500.json (about
# 500 requests, roughly 4 minutes) and writes breadth-closes.txt into -OutDir,
# one line per symbol:  SYM;2025-11-28=123.45;2025-12-01=124.5;...
# calc-breadth.ps1 turns that file into the readings. Names already in the file
# are skipped, so an interrupted run can simply be started again.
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
$inv = [Globalization.CultureInfo]::InvariantCulture

$names = Get-Content (Join-Path $RepoPath "scripts\sp500.json") -Raw | ConvertFrom-Json
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Force $OutDir | Out-Null }
$file = Join-Path $OutDir "breadth-closes.txt"
$have = @{}
if (Test-Path $file) { foreach ($l in [IO.File]::ReadAllLines($file)) { if ($l) { $have[$l.Split(";")[0]] = $true } } }

$failed = @()
$n = 0
foreach ($sym in $names) {
  $n++
  if ($have.ContainsKey($sym)) { continue }
  $url = "https://query1.finance.yahoo.com/v8/finance/chart/{0}?range={1}&interval=1d" -f [uri]::EscapeDataString($sym), $Range
  $line = $null
  for ($try = 1; $try -le 3; $try++) {
    try {
      $r = Invoke-RestMethod -Uri $url -UserAgent $UA -Headers @{ Accept = "application/json" } -TimeoutSec 20
      $res = $r.chart.result[0]
      $off = [int64]$res.meta.gmtoffset
      $ts = $res.timestamp
      $cl = $res.indicators.quote[0].close
      $sb = New-Object Text.StringBuilder
      [void]$sb.Append($sym)
      $last = ""
      for ($i = 0; $i -lt $ts.Count; $i++) {
        if ($null -eq $cl[$i]) { continue }
        $d = [DateTimeOffset]::FromUnixTimeSeconds([int64]$ts[$i] + $off).UtcDateTime.ToString("yyyy-MM-dd")
        if ($d -eq $last) { continue }
        $last = $d
        [void]$sb.Append(";").Append($d).Append("=").Append(([double]$cl[$i]).ToString("0.####", $inv))
      }
      $line = $sb.ToString()
      break
    } catch {
      Start-Sleep -Seconds (2 * $try)
    }
  }
  if ($line) { [IO.File]::AppendAllText($file, $line + "`n") } else { $failed += $sym }
  if ($n % 50 -eq 0) { Write-Host ("{0}/{1}" -f $n, $names.Count) }
  Start-Sleep -Milliseconds 120
}
Write-Host ("done; {0} failed: {1}" -f $failed.Count, ($failed -join ","))
