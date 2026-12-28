The Scarecrow wallet for Windows, without an installer
======================================================

Straw on the test network has no value and will be wiped. Do not buy it from
anyone.

Start it
--------
1. Unpack the whole zip file into a folder of your own: right-click it and
   choose "Extract All". Started from inside the zip file, the wallet does not
   find its node.
2. Start scarecrow-wallet.exe. Leave scarecrowd.exe beside it: it is the node
   and miner, and the wallet starts and stops it.

Windows calls the publisher unknown. How to check the files first:
https://donotbuystraw.com/docs/download

If it says "Could not find the WebView2 Runtime", that part of Windows is
missing. Windows 11 has it. The message has the link to Microsoft's page for it,
and the installer of the wallet fetches it by itself.

Your keys are not in this folder
--------------------------------
The wallet, its keys and the chain are kept in
%LOCALAPPDATA%\com.donotbuystraw.wallet
on this computer, the same place that the installed wallet uses. So an installed
wallet and this one show the same wallet, and only one of them runs at a time.
Taking this folder to another computer does not take your wallet along: for that
you need your 24 words or a backup.

Update it
---------
Close the wallet with "Stop and close", and unpack the new version over this
one, or into a new folder. Your wallet stays. If you move the folder and the
wallet starts with the computer, switch that off and on again in Settings.

Remove it
---------
Switch off the start with the computer in Settings, if it is on. Close the
wallet with "Stop and close", and delete this folder. Your keys stay in the
folder named above. Delete that one only if you have your 24 words.

What the installer does and this does not
-----------------------------------------
It makes an entry in the Start menu, and fetches WebView2 where it is missing.
Without that entry, Windows may not show the wallet's notifications.
