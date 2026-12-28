# Download and check a release

Download releases only from the project's GitHub pages, and check them before you run them.

| Release                                              | Page                                                                   | Files                                                                                                                                                                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Scarecrow wallet, with a window, for most people | [scarecrow-apps](https://github.com/Th3farm3r/scarecrow-apps/releases) | `scarecrow-wallet-<version>-linux-x86_64.AppImage`, `scarecrow-wallet_<version>_amd64.deb`, `scarecrow-wallet-<version>-windows-x86_64-setup.exe`, `scarecrow-wallet-<version>-windows-x86_64.zip` |
| The programs for the terminal                        | [scarecrow](https://github.com/Th3farm3r/scarecrow/releases)           | `scarecrow-<version>-linux-x86_64.tar.gz`, `scarecrow-<version>-windows-x86_64.zip`                                                                                                                |

The wallet holds its own node and miner. The programs for the terminal are for servers and for people who work in a terminal. On Windows they run in PowerShell: a double click opens a window that only says so. Both releases have a zip file for Windows: the wallet's name begins with `scarecrow-wallet`.

Beside them, each release has `SHA256SUMS`, a list of the checksums of every file on its page, and `SHA256SUMS.sig`, the Farmer's signature on that list.

## Check it

1. Download the file you want, the list and the signature into one folder. The check needs `scarecrow-release`, which is in both archives of the programs for the terminal. For the wallet, download the archive for your system too, with its own list and signature, into a second folder: both lists are called `SHA256SUMS`.

2. Check that the file matches the list:

   ```
   sha256sum --check --ignore-missing SHA256SUMS
   ```

   It must print `OK` beside the file's name. On Windows, in PowerShell, `Get-FileHash <file>` shows the checksum. Compare it with the line in the list. Large and small letters are the same.

3. Check that the Farmer signed the list. `scarecrow-release` does that. Unpack the archive, write the public key to a file, and give it both. On Linux:

   ```
   tar -xzf scarecrow-<version>-linux-x86_64.tar.gz
   echo f963574d19af7a991b276ad858e82902ef9d4ecf49b90a7e2c1fb6ea086000a1 > scarecrow-release.pub
   scarecrow-<version>-linux-x86_64/scarecrow-release verify scarecrow-release.pub SHA256SUMS
   ```

   On Windows, in PowerShell:

   ```
   Expand-Archive scarecrow-<version>-windows-x86_64.zip .
   echo f963574d19af7a991b276ad858e82902ef9d4ecf49b90a7e2c1fb6ea086000a1 > scarecrow-release.pub
   .\scarecrow-<version>-windows-x86_64\scarecrow-release.exe verify scarecrow-release.pub SHA256SUMS
   ```

   It must print `Good signature.` It looks for the signature in `SHA256SUMS.sig`. For the wallet, run the last line again in the wallet's folder, with the path of `scarecrow-release` in the other folder.

4. For the programs for the terminal on Linux, put `scarecrowd` and `scarecrow-cli` somewhere on your path:

   ```
   sudo install scarecrow-<version>-linux-x86_64/scarecrowd scarecrow-<version>-linux-x86_64/scarecrow-cli /usr/local/bin/
   ```

The Farmer's release public key is:

```
f963574d19af7a991b276ad858e82902ef9d4ecf49b90a7e2c1fb6ea086000a1
```

Compare it in at least two places: this page, the repository's README and the announcement of the test network's start. Someone who changed one place could not change them all.

The signature is SLH-DSA, a post-quantum scheme that relies only on hash functions. A check is only as trustworthy as the program doing it. The copy inside an archive checks the list that names that archive, so a forger who replaced both could make it say yes. For the strongest check, build `scarecrow-release` yourself from the source code at the release's tag, or keep a copy that you checked with an earlier release:

```
cargo run --locked --release -p sc-release -- verify release/scarecrow-release.pub <folder>/SHA256SUMS
```

Every Linux release is also reproducible: building the tagged source with `release/build.sh`, or `wallet/release/build.sh` for the graphical wallet, gives exactly the same bytes.

## Install the graphical wallet

| File                                            | How                                                                                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `.deb`                                          | `sudo apt install ./scarecrow-wallet_<version>_amd64.deb`, on Debian 12, Ubuntu 22.04 or newer |
| `.AppImage`                                     | `chmod +x` the file, and start it. Nothing is installed.                                       |
| `-setup.exe`                                    | Start it. It needs no administrator.                                                           |
| `scarecrow-wallet-<version>-windows-x86_64.zip` | Unpack all of it, and start `scarecrow-wallet.exe`. Nothing is installed.                      |

**Windows will warn you.** It says "Windows protected your PC" and calls the publisher unknown. The warning means that nobody paid for a certificate in a legal name, and this project has an anonymous founder. It says nothing about the file. Check the file as above. If the checksum and the signature are right, choose "More info" and then "Run anyway". If either is wrong, delete the file.

It is made for Windows 11. Nobody has tried it on Windows 10.

The wallet's window is drawn by Microsoft's WebView2, which Windows 11 has. Where it is missing, the installer fetches it from Microsoft. Started from the zip file, the wallet says that it is missing, with the link to Microsoft's page for it.

**With the zip file, your keys are not in the unpacked folder.** They are in the same place as with the installer, named below. So you can change from one to the other and keep your wallet. Copying the folder to another computer does not take the wallet along: for that you need your 24 words or a backup. Only one of the two runs at a time.

Every Windows release is built twice too, on the same version of GitHub's build machine, and its release notes name that version and its Visual Studio. A build on a later version may give other bytes.

## Remove the graphical wallet

If you use the zip file, switch off the start with the computer in Settings, if it is on, close the wallet and delete the unpacked folder.

Removing the program does not remove your wallet. Your keys stay on the computer, in this folder:

| System  | Folder                                    |
| ------- | ----------------------------------------- |
| Linux   | `~/.local/share/com.donotbuystraw.wallet` |
| Windows | `%LOCALAPPDATA%\com.donotbuystraw.wallet` |

**Delete that folder only if you have your 24 words.** Without the words and without the folder, your straw is gone.
