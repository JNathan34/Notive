param(
    [Parameter(Mandatory)][int]$AppPid,
    [Parameter(Mandatory)][ValidateSet('Light','Dark','Editor','EditorLight','Contrast','System','Controls')][string]$Mode,
    [Parameter(Mandatory)][string]$Scratch
)

# Examine only this run's Notive window. No desktop or clipboard capture.
$ErrorActionPreference = 'Stop'
$app = Get-Process -Id $AppPid
$dir = Get-Item -LiteralPath $Scratch
$expected = Join-Path $env:LOCALAPPDATA 'Notive\Notive.exe'
if ($app.Path -ne $expected -or $dir.LinkType -or !$dir.PSIsContainer -or
    $dir.Name -notlike 'notive-review-*' -or
    $dir.Parent.FullName -ne [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')) {
    throw 'The isolated Windows test profile was not found.'
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class NotiveCaption {
    [StructLayout(LayoutKind.Sequential)]
    public struct Box { public int left,top,right,bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct Point { public int x,y; }
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle, out Box rect);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr handle, ref Point pt);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint process);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr handle, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr handle, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr value);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr handle, int attr, out uint data, int len);
    public static int Hit(IntPtr handle, int x, int y) {
        IntPtr value;
        if(SendMessageTimeout(handle,0x84,IntPtr.Zero,(IntPtr)((y<<16) | (x&65535)),2,700,out value)==IntPtr.Zero)
            throw new InvalidOperationException("Caption hit test timed out.");
        return (int)value;
    }
    public static string Color(IntPtr handle, int attr) {
        uint value;
        int hr=DwmGetWindowAttribute(handle,attr,out value,4);
        if (hr!=0) return "unavailable";
        if (value==0xffffffff) return "default";
        return (value & 255).ToString("x2") + ((value>>8) & 255).ToString("x2") + ((value>>16) & 255).ToString("x2");
    }
}
'@
[void][NotiveCaption]::SetThreadDpiAwarenessContext([IntPtr](-4))
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$byProcess = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $AppPid)
$window = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $byProcess) |
    Where-Object { $_.Current.ClassName -eq 'Tauri Window' } | Select-Object -First 1
if (!$window -or $window.Current.ProcessId -ne $AppPid) { throw 'Unavailable window.' }
$handle = [IntPtr]$window.Current.NativeWindowHandle
$owner = [uint32]0
[void][NotiveCaption]::GetWindowThreadProcessId($handle, [ref]$owner)
if ($owner -ne $AppPid) { throw 'Unexpected window owner.' }
if ($Mode -eq 'Controls') {
    $pattern = $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
    if (!$pattern.Current.CanMaximize -or !$pattern.Current.CanMinimize) { throw 'Caption buttons missing.' }
    foreach($state in 'Maximized','Normal','Minimized','Normal') {
        $pattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]$state)
        $until = [DateTime]::UtcNow.AddSeconds(4)
        while ($pattern.Current.WindowVisualState.ToString() -ne $state) {
            if ([DateTime]::UtcNow -ge $until) { throw "Failed to set $state state." }
            Start-Sleep -Milliseconds 85
        }
        Start-Sleep -Milliseconds 215
    }
    $resize = $window.GetCurrentPattern([System.Windows.Automation.TransformPattern]::Pattern)
    $resize.Resize(550, 665)
    Write-Output 'Maximize, restore, minimize, restore and narrow resize passed'
    exit
}
$frame = [NotiveCaption+Box]::new()
$pt = [NotiveCaption+Point]::new()
if (![NotiveCaption]::GetWindowRect($handle, [ref]$frame) -or ![NotiveCaption]::ClientToScreen($handle,[ref]$pt)) { throw 'Missing caption geometry.' }
$width = $frame.right - $frame.left
$height = $pt.y - $frame.top
if ($height -lt 18 -or $height -gt 200 -or $width -lt 400 -or $width -gt 10000) { throw 'Unexpected native geometry.' }
$hits = @{}
$y = [int]($frame.top + $height * 0.62)
for($x = $frame.right - 12; $x -gt $frame.left + 30; $x -= 9) {
    $code = [NotiveCaption]::Hit($handle,$x,$y)
    $hits[$code] = $true
}
$surface = [NotiveCaption]::Color($handle,35)
# DWM's colour attributes are write-only on some builds of Windows 11.
# Read the actual caption, not the WebView CSS or the unrelated desktop.
if ([Environment]::OSVersion.Version.Build -ge 22000 -and $Mode -ne 'System') {
    $bitmap = [Drawing.Bitmap]::new($width,$height)
    try {
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $dc = $graphics.GetHdc()
            try {
                if (![NotiveCaption]::PrintWindow($handle,$dc,2)) { throw 'Test window did not render.' }
            } finally { $graphics.ReleaseHdc($dc) }
        } finally { $graphics.Dispose() }
        $sample = $bitmap.GetPixel([int]($width * 0.5),[int]($height * 0.55))
        $surface = ($sample.ToArgb() -band 0xffffff).ToString('x6')
    } finally { $bitmap.Dispose() }
}
$ink = [NotiveCaption]::Color($handle,36)
$border = [NotiveCaption]::Color($handle,34)
Write-Output "$Mode $width x $height caption $surface text $ink border $border hits $($hits.Keys -join ',')"
foreach ($code in 2,8,9,20) {
    if (!$hits.ContainsKey($code)) { throw "Missing hit area $code." }
}
if ([Environment]::OSVersion.Version.Build -lt 22000) { exit }
$expect = @{
    'Light' = 'f0effa','201a3d','d6d0e7'
    'Dark' = '141225','f8f8ff','51486e'
    'Editor' = '18162a','f8f8ff','51486e'
    'EditorLight' = 'f8f8ff','201a3d','d6d0e7'
    'Contrast' = '141225','f8f8ff','f8f8ff'
    'System' = 'default','default','default'
}[$Mode]
$check = @($surface,$ink,$border)
for($i = 0; $i -lt 3; $i++) {
    if ($check[$i] -ne 'unavailable' -and $check[$i] -ne $expect[$i]) {
        throw "Unexpected colour for $Mode at $i."
    }
}
