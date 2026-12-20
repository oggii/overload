# Checks the in-game overlay window from the outside: where it is, whether a click at a point would land on it,
# which window is in front, and (with -Shot file.png) what the main screen shows.
#   powershell -File tools\overlay-check.ps1 [-X 1280 -Y 200] [-Shot captures\screen.png]
param([int]$X = -1, [int]$Y = -1, [string]$Shot = '')
Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowW(string cls, string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetLong(IntPtr h, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static string Title(IntPtr h) { var s = new StringBuilder(200); GetWindowTextW(h, s, 200); return s.ToString(); }
}
'@
[void][W]::SetProcessDPIAware()
$o = [W]::FindWindowW([NullString]::Value, 'OG Overload overlay')
if ($o -eq [IntPtr]::Zero) { 'overlay window: none'; } else {
  $r = New-Object W+RECT; [void][W]::GetWindowRect($o, [ref]$r)
  $ex = [W]::GetLong($o, -20).ToInt64()
  "overlay window: visible=$([W]::IsWindowVisible($o)) at $($r.L),$($r.T) $($r.R - $r.L)x$($r.B - $r.T) clickThrough=$(($ex -band 0x20) -ne 0) noActivate=$(($ex -band 0x08000000) -ne 0) topmost=$(($ex -band 0x8) -ne 0)"
}
$f = [W]::GetForegroundWindow()
"in front: '$([W]::Title($f))'" + $(if ($f -eq $o) { '  <-- THE OVERLAY HAS FOCUS' } else { '' })
if ($X -ge 0) {
  $p = New-Object W+POINT; $p.X = $X; $p.Y = $Y
  $hit = [W]::GetAncestor([W]::WindowFromPoint($p), 2)
  "a click at $X,$Y lands on: '$([W]::Title($hit))'" + $(if ($hit -eq $o) { '  <-- ON THE OVERLAY' } else { '  (not the overlay)' })
}
if ($Shot) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path (Get-Location) $Shot)); "saved $Shot $($b.Width)x$($b.Height)"
}
