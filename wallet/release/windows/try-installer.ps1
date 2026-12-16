# Installs the wallet on this Windows machine, starts it, looks whether its
# window and its node are there, and removes it again.
#
#   try-installer.ps1 <installer> <folder for a picture>
param([string]$Installer, [string]$Pictures)
$ErrorActionPreference = "Stop"
$folder = "$env:LOCALAPPDATA\Scarecrow"
$data = "$env:LOCALAPPDATA\com.donotbuystraw.wallet"
New-Item -ItemType Directory -Force $Pictures | Out-Null

# The node must not call the real network from here.
New-NetFirewallRule -DisplayName "scarecrow-try" -Direction Outbound -Action Block `
    -Program "$folder\scarecrowd.exe" -RemoteAddress Internet | Out-Null

$setup = Start-Process -FilePath $Installer -ArgumentList "/S" -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "the installer ended with $($setup.ExitCode)" }
Get-ChildItem $folder | Select-Object Name, Length | Out-String | Write-Output
Get-FileHash "$folder\*.exe" | Select-Object Hash, Path | Format-List | Out-String | Write-Output

$wallet = Start-Process -FilePath "$folder\scarecrow-wallet.exe" -PassThru
for ($second = 0; ; $second++) {
    $wallet.Refresh()
    if ($wallet.HasExited) { throw "the wallet ended by itself with $($wallet.ExitCode)" }
    if ($wallet.MainWindowTitle -eq "Scarecrow" -and (Test-Path "$data\testnet\node\rpc-cookie")) { break }
    if ($second -gt 120) { throw "the wallet's window or its node did not come up" }
    Start-Sleep 1
}
Start-Sleep 15
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
[System.Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $picture.Size)
$picture.Save("$Pictures\window.png")
if (-not (Get-Process scarecrowd -ErrorAction SilentlyContinue)) { throw "the node does not run" }
if (-not (Get-Process msedgewebview2 -ErrorAction SilentlyContinue)) { throw "WebView2 does not run" }

# Closing asks, and closing again without an answer ends the wallet.
$wallet.CloseMainWindow() | Out-Null
Start-Sleep 3
$wallet.CloseMainWindow() | Out-Null
if (-not $wallet.WaitForExit(60000)) { throw "the wallet does not end" }
Start-Sleep 2
if (Get-Process scarecrowd -ErrorAction SilentlyContinue) { throw "the node outlived the wallet" }

Start-Process -FilePath "$folder\uninstall.exe" -ArgumentList "/S" -Wait
for ($second = 0; Test-Path "$folder\scarecrow-wallet.exe"; $second++) {
    if ($second -gt 60) { throw "the wallet is still installed" }
    Start-Sleep 1
}
if (-not (Test-Path "$data\testnet")) { throw "removing the program took the wallet's files along" }
Remove-NetFirewallRule -DisplayName "scarecrow-try"
Write-Output "The wallet installs, starts with its node, ends, and is removed. Its files stay."
