# Unpacks the wallet's zip file on this Windows machine, starts it as somebody
# without the installer would, looks whether its window and its own node are
# there, and closes it. Nothing may be written beside the programs.
#
#   try-zip.ps1 <zip file> <folder for a picture>
param([string]$Zip, [string]$Pictures)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Pictures | Out-Null
# A space and a letter outside ASCII, as in many people's folders.
$place = Join-Path ([System.IO.Path]::GetTempPath()) "scarecrow zip $([char]0xFC)"
if (Test-Path $place) { throw "$place is there already" }
Expand-Archive -Path $Zip -DestinationPath $place
$folders = @(Get-ChildItem $place)
if ($folders.Count -ne 1) { throw "the zip file holds more than one folder" }
$folder = $folders[0].FullName
$node = "$folder\scarecrowd.exe"
function Get-Files { (Get-ChildItem -Recurse -File $folder | Get-FileHash | ForEach-Object { "$($_.Hash) $($_.Path)" }) -join "`n" }
$before = Get-Files
Write-Output $before
foreach ($name in "scarecrow-wallet.exe", "scarecrowd.exe", "README.txt", "LICENSE-MIT.txt", "LICENSE-APACHE.txt", "THIRD-PARTY-LICENCES.txt") {
    if (-not (Test-Path "$folder\$name")) { throw "$name is not in the zip file" }
}

# The node must not call the real network from here.
New-NetFirewallRule -DisplayName "scarecrow-try-zip" -Direction Outbound -Action Block `
    -Program $node -RemoteAddress Internet | Out-Null
# Windows' own "Extract All" marks each file as coming from the internet. The
# wallet must be able to start its node all the same.
Set-Content -Path $node -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3"

function Get-Node { Get-Process scarecrowd -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } }
if (Get-Process scarecrow-wallet, scarecrowd -ErrorAction SilentlyContinue) { throw "a wallet or a node runs already" }
$started = Get-Date
$cookie = "$env:LOCALAPPDATA\com.donotbuystraw.wallet\testnet\node\rpc-cookie"
$wallet = Start-Process -FilePath "$folder\scarecrow-wallet.exe" -PassThru
for ($second = 0; ; $second++) {
    $wallet.Refresh()
    if ($wallet.HasExited) { throw "the wallet ended by itself with $($wallet.ExitCode)" }
    $answers = (Test-Path $cookie) -and (Get-Item $cookie).LastWriteTime -ge $started
    if ($wallet.MainWindowTitle -eq "Scarecrow" -and (Get-Node) -and $answers) { break }
    if ($second -gt 120) { throw "the wallet's window or its node did not come up" }
    Start-Sleep 1
}
Start-Sleep 15
if (-not (Get-Node)) { throw "the node does not run on" }
if (-not (Get-Process msedgewebview2 -ErrorAction SilentlyContinue)) { throw "WebView2 does not run" }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
[System.Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $picture.Size)
$picture.Save("$Pictures\zip-window.png")

# Closing asks, and closing again without an answer ends the wallet.
$wallet.CloseMainWindow() | Out-Null
Start-Sleep 3
$wallet.CloseMainWindow() | Out-Null
if (-not $wallet.WaitForExit(60000)) { throw "the wallet does not end" }
Start-Sleep 2
if (Get-Node) { throw "the node outlived the wallet" }
if ((Get-Files) -ne $before) { throw "something was written beside the programs" }
Remove-Item -Recurse -Force $place
Remove-NetFirewallRule -DisplayName "scarecrow-try-zip"
Write-Output "The wallet runs from its unpacked zip file with its own node, ends with it, and leaves nothing in its folder."
