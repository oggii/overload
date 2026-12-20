# A stand-in for the game window, to test the in-game overlay without a match: a plain window with the game's title.
# The overlay of a mock build (--mock, in-game step) lays itself over it like over the real game.
#   powershell -File tools\fake-game.ps1 [-Seconds 40] [-X 300 -Y 200 -W 1280 -H 720]
param([int]$Seconds = 40, [int]$X = 300, [int]$Y = 200, [int]$W = 1280, [int]$H = 720)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
$f = New-Object System.Windows.Forms.Form
$f.Text = 'League of Legends (TM) Client'; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point $X, $Y
$f.ClientSize = New-Object System.Drawing.Size $W, $H; $f.BackColor = [System.Drawing.Color]::FromArgb(40, 60, 50)
$f.Add_Shown({ $f.Activate(); $p = $f.PointToScreen([System.Drawing.Point]::Empty); "game area: $($p.X),$($p.Y) $($f.ClientSize.Width)x$($f.ClientSize.Height)" | Out-File -Encoding ascii (Join-Path $env:TEMP 'fake-game.txt') })
$f.Add_Click({ 'clicked ' + (Get-Date -Format HH:mm:ss.fff) | Out-File -Append -Encoding ascii (Join-Path $env:TEMP 'fake-game.txt') })
$t = New-Object System.Windows.Forms.Timer; $t.Interval = $Seconds * 1000; $t.Add_Tick({ $f.Close() }); $t.Start()
[System.Windows.Forms.Application]::Run($f)
