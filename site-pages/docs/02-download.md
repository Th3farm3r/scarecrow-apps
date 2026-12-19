# Download and check a release

The test network hasn't started yet, and there is nothing to download yet. The start will be announced on the home page at least three days ahead.

Download releases only from the project's GitHub pages, and check them before you run them.

| Release                                              | Page                                                                   | Files                                                                                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Scarecrow wallet, with a window, for most people | [scarecrow-apps](https://github.com/Th3farm3r/scarecrow-apps/releases) | `scarecrow-wallet-<version>-linux-x86_64.AppImage`, `scarecrow-wallet_<version>_amd64.deb`, `scarecrow-wallet-<version>-windows-x86_64-setup.exe` |
| The programs for the terminal                        | [scarecrow](https://github.com/Th3farm3r/scarecrow/releases)           | `scarecrow-<version>-linux-x86_64.tar.gz`, `scarecrow-<version>-windows-x86_64.zip`                                                               |

The wallet holds its own node and miner. The programs for the terminal are for servers and for people who work in a terminal. On Windows they run in PowerShell: a double click opens a window that only says so.

Beside them, each release has `SHA256SUMS`, a list of checksums, and `SHA256SUMS.sig`, the Farmer's signature on that list.

## Check it

1. Download the file you want, the list and the signature into one folder.

2. Check that the file matches the list:

   ```
   sha256sum --check --ignore-missing SHA256SUMS
   ```

   It must print `OK` beside the file's name. On Windows, in PowerShell, `Get-FileHash <file>` shows the checksum. Compare it with the line in the list. Large and small letters are the same.

3. Check that the Farmer signed the list. `scarecrow-release` does that. Write the public key to a file, and give it both:

   ```
   echo f963574d19af7a991b276ad858e82902ef9d4ecf49b90a7e2c1fb6ea086000a1 > scarecrow-release.pub
   scarecrow-release verify scarecrow-release.pub SHA256SUMS
   ```

   It must print `Good signature.` It looks for the signature in `SHA256SUMS.sig`.

4. Unpack the archive and put `scarecrowd` and `scarecrow-cli` somewhere on your path:

   ```
   tar -xzf scarecrow-<version>-linux-x86_64.tar.gz
   sudo install scarecrow-<version>-linux-x86_64/scarecrowd scarecrow-<version>-linux-x86_64/scarecrow-cli /usr/local/bin/
   ```

The Farmer's release public key is:

```
f963574d19af7a991b276ad858e82902ef9d4ecf49b90a7e2c1fb6ea086000a1
```

Compare it in at least two places: this page, the repository's README and the announcement of the test network's start. Someone who changed one place could not change them all.

The signature is SLH-DSA, a post-quantum scheme that relies only on hash functions. A check is only as trustworthy as the program doing it. For the strongest check, build `scarecrow-release` yourself from the source code at the release's tag, instead of using the copy inside the archive you are checking:

```
cargo run --locked --release -p sc-release -- verify release/scarecrow-release.pub <folder>/SHA256SUMS
```

Every Linux release is also reproducible: building the tagged source with `release/build.sh`, or `wallet/release/build.sh` for the graphical wallet, gives exactly the same bytes.

## Install the graphical wallet

| File         | How                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `.deb`       | `sudo apt install ./scarecrow-wallet_<version>_amd64.deb`, on Debian 12, Ubuntu 22.04 or newer |
| `.AppImage`  | `chmod +x` the file, and start it. Nothing is installed.                                       |
| `-setup.exe` | Start it. It needs no administrator.                                                           |

**Windows will warn you.** It says "Windows protected your PC" and calls the publisher unknown. The warning means that nobody paid for a certificate in a legal name, and this project has an anonymous founder. It says nothing about the file. Check the file as above. If the checksum and the signature are right, choose "More info" and then "Run anyway". If either is wrong, delete the file.

It is made for Windows 11. Nobody has tried it on Windows 10.

The wallet's window is drawn by Microsoft's WebView2, which Windows 11 has. Where it is missing, the installer fetches it from Microsoft.

Every Windows release is built twice too, on the same version of GitHub's build machine, and its release notes name that version and its Visual Studio. A build on a later version may give other bytes.

## Remove the graphical wallet

Removing the program does not remove your wallet. Your keys stay on the computer, in this folder:

| System  | Folder                                    |
| ------- | ----------------------------------------- |
| Linux   | `~/.local/share/com.donotbuystraw.wallet` |
| Windows | `%LOCALAPPDATA%\com.donotbuystraw.wallet` |

**Delete that folder only if you have your 24 words.** Without the words and without the folder, your straw is gone.
