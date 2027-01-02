# Stops only the Overload builds started from this repo (src-tauri\target\...\overload.exe), not an installed copy.
$root = Split-Path -Parent $PSScriptRoot
$mine = @(Get-CimInstance Win32_Process -Filter "name='overload.exe'" | Where-Object { $_.ExecutablePath -like "$root\*" })
$mine | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Output "stopped $($mine.Count)"
