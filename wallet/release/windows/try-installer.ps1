# Installs the wallet on this Windows machine, starts it, looks whether its
# window and its node are there, installs it again over itself, and removes it,
# also while it runs, or while a node started by hand runs. The keys must
# outlast all of that.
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

# Updating or removing while the wallet runs with its node, or while a node
# started by hand from the program's folder runs, stops them first: no node
# is left mining with nothing to show it, and its program is replaced or
# removed (Q85).
function Get-Node {
    Get-Process scarecrowd -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq "$folder\scarecrowd.exe" }
}
function Wait-Node([string]$Whose) {
    for ($second = 0; -not (Get-Node); $second++) {
        if ($second -gt 120) { throw "$Whose node did not come up" }
        Start-Sleep 1
    }
}
function Start-LoneNode {
    Start-Process -FilePath "$folder\scarecrowd.exe" -WindowStyle Hidden -ArgumentList `
        "--data-dir", "$env:TEMP\scarecrow-lone-node", "--listen", "127.0.0.1:0", `
        "--rpc-bind", "127.0.0.1:0", "--seed", "/ip4/127.0.0.1/tcp/1" | Out-Null
    Wait-Node "the lone"
}
function Install-Over([string]$While) {
    $setup = Start-Process -FilePath $Installer -ArgumentList "/S" -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "the installer ended with $($setup.ExitCode) while $While" }
}
function Assert-Stopped([string]$After) {
    Start-Sleep 2
    if (Get-Node) { throw "a node from the program's folder runs on after $After" }
    if (Get-Process scarecrow-wallet -ErrorAction SilentlyContinue) { throw "the wallet runs on after $After" }
}

Start-Process -FilePath "$folder\scarecrow-wallet.exe" | Out-Null
Wait-Node "the wallet's"
Install-Over "the wallet ran"
Assert-Stopped "an update while the wallet ran"
Start-LoneNode
Install-Over "a node started by hand ran"
Assert-Stopped "an update while a node started by hand ran"
Start-LoneNode
Start-Process -FilePath "$folder\uninstall.exe" -ArgumentList "/S" -Wait
for ($second = 0; Test-Path "$folder\scarecrow-wallet.exe"; $second++) {
    if ($second -gt 60) { throw "the wallet is still installed" }
    Start-Sleep 1
}
Assert-Stopped "a removal while a node started by hand ran"
if (Test-Path "$folder\scarecrowd.exe") { throw "the node's program outlived the removal" }
Install-Over "nothing ran"
Remove-Item -Recurse -Force "$env:TEMP\scarecrow-lone-node" -ErrorAction SilentlyContinue

# A file where the keys are. No installer looks into it.
$keys = "$data\testnet\wallet.dat"
if (Test-Path $keys) { throw "there is a wallet already" }
Set-Content -Path $keys -Value "stands in for the keys"
function Assert-Keys([string]$After) {
    if (-not (Test-Path $keys) -or (Get-Content $keys) -ne "stands in for the keys") {
        throw "the keys are gone after $After"
    }
}
function Install-Again([string[]]$Arguments) {
    $setup = Start-Process -FilePath $Installer -ArgumentList $Arguments -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "the installer ended with $($setup.ExitCode)" }
    if (-not (Test-Path "$folder\scarecrow-wallet.exe")) { throw "the wallet is not installed" }
}
function Wait-Removed {
    for ($second = 0; Test-Path "$folder\scarecrow-wallet.exe"; $second++) {
        if ($second -gt 60) { throw "the wallet is still installed" }
        Start-Sleep 1
    }
}

# The start with the computer, as the wallet writes it, and the mark Task
# Manager leaves when it is switched off there. Updates keep both; a
# removal takes both away.
$run = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$approved = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
if (-not (Test-Path $approved)) { New-Item -Path $approved -Force | Out-Null }
Set-ItemProperty -Path $run -Name "Scarecrow" -Value "`"$folder\scarecrow-wallet.exe`" --background"
Set-ItemProperty -Path $approved -Name "Scarecrow" -Type Binary -Value ([byte[]](3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0))
function Test-Start([string]$Path) {
    $null -ne (Get-ItemProperty -Path $Path -Name "Scarecrow" -ErrorAction SilentlyContinue)
}
function Assert-Start([string]$After) {
    if (-not ((Test-Start $run) -and (Test-Start $approved))) { throw "the start with the computer is gone after $After" }
}

Install-Again "/S"
Assert-Keys "the installer ran over the program"
Assert-Start "the installer ran over the program"
Install-Again "/S", "/UPDATE"
Assert-Keys "an update"
Assert-Start "an update"
# A newer installer that removes the old version first runs its uninstaller
# in place, as here.
Start-Process -FilePath "$folder\uninstall.exe" -ArgumentList "/S", "_?=$folder" -Wait
Wait-Removed
Assert-Keys "an update that removed the old version first"
Assert-Start "an update that removed the old version first"
Install-Again "/S"

# Tauri's own uninstaller deletes the keys with this switch. Ours does not
# know it.
Start-Process -FilePath "$folder\uninstall.exe" -ArgumentList "/S", "/DELETEAPPDATA" -Wait
Wait-Removed
Assert-Keys "a removal"
if ((Test-Start $run) -or (Test-Start $approved)) { throw "the start with the computer outlived the program" }

# Once more with its pages, for a picture of the last one.
Install-Again "/S"
Start-Process -FilePath "$folder\uninstall.exe"
$shell = New-Object -ComObject WScript.Shell
Start-Sleep 5
$shell.AppActivate("Scarecrow Uninstall") | Out-Null
$shell.SendKeys("{ENTER}")
Wait-Removed
Start-Sleep 5
[System.Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $picture.Size)
$picture.Save("$Pictures\removed.png")
Assert-Keys "a removal by hand"
Remove-Item $keys
Remove-NetFirewallRule -DisplayName "scarecrow-try"
Write-Output "The wallet installs, starts with its node, ends, is updated and removed, also while it or a node runs. Its keys stay, and its start with the computer goes with it."
