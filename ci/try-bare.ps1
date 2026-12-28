# Takes WebView2 away, and starts the published wallet from its zip file, then
# with its installer.
param([string]$Pictures)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Pictures | Out-Null
$page = "https://github.com/Th3farm3r/scarecrow-apps/releases/download/v0.1.1"
$work = "$env:RUNNER_TEMP\bare"; New-Item -ItemType Directory -Force $work | Out-Null
foreach ($f in "scarecrow-wallet-0.1.1-windows-x86_64.zip", "scarecrow-wallet-0.1.1-windows-x86_64-setup.exe") { Invoke-WebRequest "$page/$f" -OutFile "$work\$f" }
(Get-FileHash "$work\*").Hash
function Get-WebView {
    $id = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    foreach ($k in "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id", "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id") {
        $v = (Get-ItemProperty $k -ErrorAction SilentlyContinue).pv; if ($v) { "$k $v" }
    }
    Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application" -Directory -ErrorAction SilentlyContinue | ForEach-Object FullName
}
function Save-Screen([string]$Name) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $p = New-Object System.Drawing.Bitmap $s.Width, $s.Height
    [System.Drawing.Graphics]::FromImage($p).CopyFromScreen(0, 0, 0, 0, $p.Size); $p.Save("$Pictures\$Name.png")
}
Write-Output "RESULT WebView2 before: $((Get-WebView) -join ' | ')"
foreach ($s in Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\Installer\setup.exe" -ErrorAction SilentlyContinue) {
    $r = Start-Process $s.FullName -ArgumentList "--uninstall", "--msedgewebview", "--system-level", "--verbose-logging", "--force-uninstall" -Wait -PassThru
    Write-Output "uninstall ended with $($r.ExitCode)"
}
Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 5
$left = Get-WebView
Write-Output "RESULT WebView2 after the removal: $($left -join ' | ')"

New-NetFirewallRule -DisplayName "bare" -Direction Outbound -Action Block -Program "$work\z\scarecrow-wallet-0.1.1-windows-x86_64\scarecrowd.exe" -RemoteAddress Internet | Out-Null
Expand-Archive "$work\*.zip" "$work\z"
$err = "$work\stderr.txt"
$w = Start-Process "$work\z\scarecrow-wallet-0.1.1-windows-x86_64\scarecrow-wallet.exe" -PassThru -RedirectStandardError $err
$handle = $w.Handle
for ($i = 0; $i -lt 40 -and -not $w.HasExited; $i++) { Start-Sleep 1; $w.Refresh() }
Save-Screen "zip-without-webview2"
Write-Output "RESULT the zip's wallet without WebView2: ended=$($w.HasExited) code=$(if ($w.HasExited) { $w.ExitCode }) after=$i s title='$($w.MainWindowTitle)' node=$(@(Get-Process scarecrowd -ErrorAction SilentlyContinue).Count)"
Write-Output "RESULT its words: $((Get-Content $err -Raw))"
if (-not $w.HasExited) { $w.Kill($true) }
Get-Process scarecrowd -ErrorAction SilentlyContinue | Stop-Process -Force

$s = Start-Process "$work\scarecrow-wallet-0.1.1-windows-x86_64-setup.exe" -ArgumentList "/S" -Wait -PassThru
Write-Output "RESULT the installer ended with $($s.ExitCode); WebView2 now: $((Get-WebView) -join ' | ')"
