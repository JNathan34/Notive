param(
    [Parameter(Mandatory)][int]$AppPid,
    [Parameter(Mandatory)][ValidateSet('choose', 'close', 'resize')][string]$Action,
    [string]$Folder,
    [long]$WindowHandle
)

# Only operate on the installed test process. Never send keystrokes to the
# active desktop or inspect another application's windows, files or clipboard.
$ErrorActionPreference = 'Stop'
$app = Get-Process -Id $AppPid
if ($app.Path -ne (Join-Path $env:LOCALAPPDATA 'Notive\Notive.exe')) {
    throw 'Unexpected test process.'
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$byProcess = New-Object System.Windows.Automation.PropertyCondition -ArgumentList ([System.Windows.Automation.AutomationElement]::ProcessIdProperty), $AppPid
if ($Action -in 'close', 'resize') {
    $windows = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $byProcess)
    $window = $windows | Where-Object { $_.Current.ClassName -eq 'Tauri Window' } | Select-Object -First 1
    # A WebView2 started with a hidden process window can leave the desktop
    # control tree when it is resized. Reuse only the same verified handle.
    if (-not $window -and $WindowHandle) {
        $window = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
    }
    if (-not $window -or $window.Current.ProcessId -ne $AppPid -or $window.Current.ClassName -ne 'Tauri Window') {
        throw 'The application window could not be identified.'
    }
}
if ($Action -eq 'close') {
    $pattern = $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
    $pattern.Close()
    if (-not $app.WaitForExit(10000)) {
        $classes = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $byProcess) | ForEach-Object { $_.Current.ClassName }
        throw ('The test window did not close cleanly. Open window types ' + ($classes -join ', '))
    }
    exit
}
if ($Action -eq 'resize') {
    Write-Output $window.Current.NativeWindowHandle
    $resize = $window.GetCurrentPattern([System.Windows.Automation.TransformPattern]::Pattern)
    $resize.Resize(960, 720)
    exit
}

$selection = Get-Item -LiteralPath $Folder
$temporary = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\')
if (-not $selection.PSIsContainer -or $selection.Parent.Name -notlike 'notive-review-*' -or
    $selection.Parent.Parent.FullName -ne $temporary -or
    -not (Test-Path -LiteralPath (Join-Path $Folder 'Fixture.md') -PathType Leaf)) {
    throw 'A disposable test directory is required.'
}

$deadline = [DateTime]::UtcNow.AddSeconds(15)
do {
    $windows = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $byProcess)
    $picker = $windows | Where-Object { $_.Current.ClassName -eq '#32770' } | Select-Object -First 1
    if ($picker) {
        $controls = $picker.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $inputBox = $controls | Where-Object {
            $_.Current.AutomationId -eq '1152' -and $_.Current.ClassName -eq 'Edit'
        } | Select-Object -First 1
        $ok = $controls | Where-Object {
            $_.Current.AutomationId -eq '1' -and $_.Current.ClassName -eq 'Button'
        } | Select-Object -First 1
        $value = $null
        $invoke = $null
        if ($inputBox -and $ok) {
            if (-not $inputBox.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$value)) {
                throw 'Windows folder selection does not support text input.'
            }
            if (-not $ok.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
                throw 'The select folder action was unavailable.'
            }
            $value.SetValue($selection.FullName)
            $invoke.Invoke()
            exit
        }
    }
    Start-Sleep -Milliseconds 160
} while ([DateTime]::UtcNow -lt $deadline)
throw 'The native folder picker was unavailable.'
