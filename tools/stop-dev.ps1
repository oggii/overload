# Stops only the Overload dev instance (electron.exe from this repo's node_modules).
$root = (Resolve-Path "$PSScriptRoot\..").Path
Get-CimInstance Win32_Process -Filter "name='electron.exe'" | Where-Object { $_.ExecutablePath -like "$root*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Output "stopped"
