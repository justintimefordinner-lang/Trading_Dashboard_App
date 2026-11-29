# Example-data refresh, step 2b: turn breadth-closes.txt (fetch-breadth.ps1) into
# the S5FI readings: the share of S&P 500 names closing above their own 50-day
# average at -AsOf, the same reading at the last 8 weekly closes, and the
# least-squares slope over the last 6 of those (the bridge's definition).
# Writes breadth.json into -OutDir.
#
# ASCII only: Windows PowerShell 5.1 reads .ps1 files as ANSI.
param(
  [Parameter(Mandatory = $true)][string]$OutDir,
  [Parameter(Mandatory = $true)][string]$AsOf,
  [string]$OutName = "breadth.json"
)
$ErrorActionPreference = "Stop"
$inv = [Globalization.CultureInfo]::InvariantCulture

# symbol -> parallel arrays of dates and closes. The symbol list is kept apart:
# a hashtable key named KEYS (Keysight) shadows the table's own .Keys property.
$symbols = New-Object System.Collections.Generic.List[string]
$series = @{}
$calendar = @{}
foreach ($line in [IO.File]::ReadAllLines((Join-Path $OutDir "breadth-closes.txt"))) {
  if (-not $line) { continue }
  $parts = $line.Split(";")
  $n = $parts.Length - 1
  $dates = New-Object string[] $n
  $closes = New-Object double[] $n
  for ($i = 1; $i -le $n; $i++) {
    $kv = $parts[$i].Split("=")
    $dates[$i - 1] = $kv[0]
    $closes[$i - 1] = [double]::Parse($kv[1], $inv)
    $calendar[$kv[0]] = 1 + [int]$calendar[$kv[0]]
  }
  $series[$parts[0]] = @{ dates = $dates; closes = $closes }
  $symbols.Add($parts[0])
}
# Trading days: dates most of the names have a bar on, up to -AsOf.
$min = [int]($symbols.Count / 2)
$days = @($calendar.Keys | Where-Object { $calendar[$_] -ge $min -and $_ -le $AsOf } | Sort-Object)
if ($days[$days.Count - 1] -ne $AsOf) { throw "no trading day at $AsOf (last is $($days[$days.Count - 1]))" }

# Last trading day of each week, newest 8.
function WeekKey([string]$d) {
  $dt = [datetime]::ParseExact($d, "yyyy-MM-dd", $inv)
  return $dt.AddDays(-(([int]$dt.DayOfWeek + 6) % 7)).ToString("yyyy-MM-dd") # that week's Monday
}
$weekly = New-Object System.Collections.Generic.List[string]
for ($i = $days.Count - 1; $i -ge 0 -and $weekly.Count -lt 8; $i--) {
  if ($i -eq $days.Count - 1 -or (WeekKey $days[$i]) -ne (WeekKey $days[$i + 1])) { $weekly.Insert(0, $days[$i]) }
}

function Breadth([string]$day) {
  $above = 0; $priced = 0
  foreach ($s in $symbols) {
    $d = $series[$s].dates; $c = $series[$s].closes
    $idx = [Array]::BinarySearch($d, $day, [StringComparer]::Ordinal)
    if ($idx -lt 0) { continue }   # no bar that day
    if ($idx -lt 49) { continue }  # not 50 closes yet
    $sum = 0.0
    for ($j = $idx - 49; $j -le $idx; $j++) { $sum += $c[$j] }
    $priced++
    if ($c[$idx] -gt $sum / 50) { $above++ }
  }
  return @{ pct = [math]::Round(100.0 * $above / $priced, 1); priced = $priced }
}

$readings = @()
foreach ($d in $weekly) { $b = Breadth $d; $readings += $b.pct; Write-Host ("{0}  {1,5}%  ({2} names priced)" -f $d, $b.pct, $b.priced) }
$now = Breadth $AsOf

# Least-squares slope, points per week, over the last 6 weekly closes.
$y = $readings[($readings.Count - 6)..($readings.Count - 1)]
$xm = 2.5; $ym = ($y | Measure-Object -Average).Average
$num = 0.0; $den = 0.0
for ($i = 0; $i -lt 6; $i++) { $num += ($i - $xm) * ($y[$i] - $ym); $den += ($i - $xm) * ($i - $xm) }
$slope = [math]::Round($num / $den, 2)

$out = [ordered]@{ asOf = $AsOf; priced = $now.priced; s5fi = $now.pct; weeklyDates = $weekly.ToArray(); weekly = $readings; slope = $slope }
[IO.File]::WriteAllText((Join-Path $OutDir $OutName), ($out | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
Write-Host ("s5fi {0}  slope {1}/wk  ->  {2}" -f $now.pct, $slope, (Join-Path $OutDir $OutName))
