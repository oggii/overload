# Memory of a running Overload: the app process plus its WebView2 child processes, one line per process.
# usage: powershell -File tools\mem.ps1 [-Match <text in the command line, e.g. the data folder name>]
param([string]$Match = "ch.oggi.overload")
$procs = Get-CimInstance Win32_Process | Where-Object { ($_.Name -in @('overload.exe', 'msedgewebview2.exe')) -and ($_.CommandLine -like "*$Match*") }
$rows = foreach ($c in $procs) {
  $p = Get-Process -Id $c.ProcessId -ErrorAction SilentlyContinue
  if ($p) {
    $type = if ($c.CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'main' }
    if ($c.CommandLine -match '--utility-sub-type=([\w.]+)') { $type = "$type " + ($Matches[1] -replace '^.*\.', '') }
    [pscustomobject]@{ Name = $c.Name; Type = $type; Id = $c.ProcessId; Parent = $c.ParentProcessId; PrivateMB = [math]::Round($p.PrivateMemorySize64 / 1MB); WorkingMB = [math]::Round($p.WorkingSet64 / 1MB) }
  }
}
$rows | Sort-Object PrivateMB -Descending | ForEach-Object { "{0,-20} {1,-28} pid {2,-6} parent {3,-6} private {4,4} MB  working {5,4} MB" -f $_.Name, $_.Type, $_.Id, $_.Parent, $_.PrivateMB, $_.WorkingMB }
"TOTAL {0} processes: private {1} MB, working set {2} MB" -f @($rows).Count, ($rows | Measure-Object PrivateMB -Sum).Sum, ($rows | Measure-Object WorkingMB -Sum).Sum
