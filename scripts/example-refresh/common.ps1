# Shared helpers for the example-data refresh scripts (dot-sourced).
# ASCII only: Windows PowerShell 5.1 reads .ps1 files as ANSI.
$script:inv = [Globalization.CultureInfo]::InvariantCulture
$script:utf8 = New-Object Text.UTF8Encoding($false)

# Number as text. Fmt2 always shows two decimals (1015.80); Num drops trailing zeros (15.5).
function Num([double]$x, [int]$dec = 2) {
  if ($dec -le 0) { return [math]::Round($x, 0, [MidpointRounding]::AwayFromZero).ToString("0", $script:inv) }
  return [math]::Round($x, $dec, [MidpointRounding]::AwayFromZero).ToString("0." + ("#" * $dec), $script:inv)
}
function Fmt2([double]$x) { return [math]::Round($x, 2, [MidpointRounding]::AwayFromZero).ToString("0.00", $script:inv) }
function Fmt1([double]$x) { return [math]::Round($x, 1, [MidpointRounding]::AwayFromZero).ToString("0.0", $script:inv) }

# --- quotes ------------------------------------------------------------------
function Load-Quotes([string]$dataDir) {
  $script:Q = Get-Content (Join-Path $dataDir "quotes.json") -Raw | ConvertFrom-Json
}
function Sym-Key([string]$sym) {
  switch ($sym) { "VIX" { return "^VIX" } "BTC" { return "BTC-USD" } "ETH" { return "ETH-USD" } default { return $sym } }
}
# Index of the last bar on or before a date (yyyy-MM-dd); -1 when there is none.
function Bar-Index([string]$sym, [string]$date) {
  $o = $script:Q.(Sym-Key $sym)
  if (-not $o) { throw "no quotes for $sym" }
  $lo = 0; $hi = $o.dates.Count - 1; $ans = -1
  while ($lo -le $hi) {
    $mid = [int](($lo + $hi) / 2)
    if ([string]::CompareOrdinal($o.dates[$mid], $date) -le 0) { $ans = $mid; $lo = $mid + 1 } else { $hi = $mid - 1 }
  }
  return $ans
}
# Close on or before a date.
function Px-At([string]$sym, [string]$date) {
  $i = Bar-Index $sym $date
  if ($i -lt 0) { throw "$sym has no bar on or before $date" }
  return [double]$script:Q.(Sym-Key $sym).closes[$i]
}
function Day-Add([string]$date, [int]$days) {
  return [datetime]::ParseExact($date, "yyyy-MM-dd", $script:inv).AddDays($days).ToString("yyyy-MM-dd")
}
function Day-Diff([string]$from, [string]$to) {
  return [int]([datetime]::ParseExact($to, "yyyy-MM-dd", $script:inv) - [datetime]::ParseExact($from, "yyyy-MM-dd", $script:inv)).TotalDays
}

# --- strikes -----------------------------------------------------------------
# The listed strike step for a price: 50c under 25, 1 under 50, 2.50 under 150,
# 5 under 400 and 10 above. The index funds trade in 5s all the way up.
function Strike-Step([double]$price, [string]$sym = "") {
  if ($sym -eq "QQQ" -or $sym -eq "SMH" -or $sym -eq "SPY") { return 5 }
  if ($price -lt 25) { return 0.5 }
  if ($price -lt 50) { return 1 }
  if ($price -lt 150) { return 2.5 }
  if ($price -lt 400) { return 5 }
  return 10
}
function Round-Strike([double]$x, [double]$price, [string]$sym = "") {
  $step = Strike-Step $price $sym
  return [math]::Round($x / $step, 0, [MidpointRounding]::AwayFromZero) * $step
}

# --- Black-Scholes, no carry ---------------------------------------------------
# [math]::Max(0, x) with a literal 0 binds the integer overload and rounds x: cast to double.
function Norm-Cdf([double]$x) {
  $t = 1 / (1 + 0.2316419 * [math]::Abs($x))
  $d = 0.3989423 * [math]::Exp(-$x * $x / 2)
  $p = $d * $t * (0.3193815 + $t * (-0.3565638 + $t * (1.781478 + $t * (-1.821256 + $t * 1.330274))))
  if ($x -gt 0) { return 1 - $p } else { return $p }
}
# type: "put" or "call"; years may be zero (then the option is worth its intrinsic value).
function Bs-Price([string]$type, [double]$spot, [double]$strike, [double]$years, [double]$vol) {
  $intrinsic = if ($type -eq "put") { [math]::Max([double]0, [double]($strike - $spot)) } else { [math]::Max([double]0, [double]($spot - $strike)) }
  $sd = $vol * [math]::Sqrt([math]::Max([double]0, $years))
  if ($sd -le 0) { return $intrinsic }
  $d1 = ([math]::Log($spot / $strike) + 0.5 * $sd * $sd) / $sd
  $d2 = $d1 - $sd
  if ($type -eq "put") { $v = $strike * (Norm-Cdf (-$d2)) - $spot * (Norm-Cdf (-$d1)) }
  else { $v = $spot * (Norm-Cdf $d1) - $strike * (Norm-Cdf $d2) }
  return [math]::Max([double]$intrinsic, [double]$v)
}
# Volatility that prices the option at $price; clamped to 5%..300%.
function Bs-Implied([string]$type, [double]$spot, [double]$strike, [double]$years, [double]$price) {
  $lo = 0.05; $hi = 3.0
  for ($i = 0; $i -lt 60; $i++) {
    $mid = ($lo + $hi) / 2
    if ((Bs-Price $type $spot $strike $years $mid) -lt $price) { $lo = $mid } else { $hi = $mid }
  }
  return ($lo + $hi) / 2
}
