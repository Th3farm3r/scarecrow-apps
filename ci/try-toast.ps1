# Whether Windows takes a notification under the wallet's app ID, or another.
param([string]$When, [switch]$Register)
$real = "com.donotbuystraw.wallet"; $other = "com.donotbuystraw.try"
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
Get-Service WpnService | Select-Object Status, Name | Out-String | Write-Output
Get-Process explorer -ErrorAction SilentlyContinue | Select-Object Id, SessionId | Out-String | Write-Output
Write-Output "Start menu:"; Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter "Scarecrow*" | ForEach-Object FullName
if ($Register) {
    $key = "HKCU:\Software\Classes\AppUserModelId\$other"
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name DisplayName -Value "Scarecrow"
}
foreach ($id in $real, $other) {
    $said = @()
    try {
        $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id)
        try { $said += "setting: $($notifier.Setting)" } catch { $said += "setting fails: $($_.Exception.Message.Trim())" }
        $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
        $xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>A block found</text><text>try</text></binding></visual></toast>")
        $toast = New-Object Windows.UI.Notifications.ToastNotification $xml
        try { $notifier.Show($toast); $said += "show: no error" } catch { $said += "show fails: $($_.Exception.Message.Trim())" }
        Start-Sleep 3
        try { $said += "kept in the notification centre: $(@([Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory($id)).Count)" } catch { $said += "history fails: $($_.Exception.Message.Trim())" }
    } catch { $said += "fails: $($_.Exception.Message.Trim())" }
    Write-Output "RESULT [$When] ${id}: $($said -join '; ')"
}
exit 0
