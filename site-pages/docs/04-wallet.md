# Make a wallet and keep it safe

Your wallet is 24 words. Whoever has them can spend your straw, and nobody can give them back if you lose them: not the Farmer, not the Scarecrow, not this software.

## In the wallet

The wallet with a window leads you through all of it. At its first start it makes your 24 words, shows them once, and asks for three of them back, so that you know you have them. It asks for a passphrase of at least 8 characters, which locks the wallet on this computer. Receive gives you an address with its QR code, and a new one whenever you want. To restore, choose it on the first screen and type the 24 words: the wallet finds the addresses you used by itself. Settings shows the words again after your passphrase. Under "Tell me when", Settings chooses what the desktop tells you while the window is closed: straw arriving, a block this computer found, a day's batch unlocking, mining stopping by itself, and one miner with more than half of the mining. With amounts hidden, the notifications show no amounts either. Settings can also start Scarecrow in the background when you log in. It's off until you switch it on. The wallet then waits in the tray, locked, and mining goes on as you left it. The switch shows what your system will do, so if you turn it off in Task Manager's Startup apps or your desktop's own settings, it shows off.

## Backup

The 24 words bring back your straw, every address and everything the chain holds. They don't bring back what's only on your computer: labels, contacts, notes and settings. For those, the wallet writes a backup file after each change, in a Scarecrow folder in your documents. It holds no keys, and only your 24 words open it, so you can keep it anywhere. The newest 5 are kept. To bring one back, restore the wallet from its words, then open Settings, Backup, "Restore from a file". The wallet shows what the file holds before it brings anything back. The backups it makes after a restore never push out the files from before, wherever you keep them, until you press "Back up now".

"Check my paper" asks for three of your words and says only whether they're right. The wallet asks you to look at your paper twice a year.

The rest of this page is for the terminal.

## Create one

In a terminal:

```
scarecrow-cli new-wallet
```

1. Choose a passphrase of at least 8 characters. It locks the wallet file on this computer.
2. Write down the 24 words, in order, on paper. They are shown once.
3. Keep the paper somewhere safe. No photos, no screenshots, no notes app, no email.

The wallet file is `~/.scarecrow/testnet-wallet.dat`. It holds the random number behind your 24 words, encrypted under the passphrase. So the file and the passphrase together are worth as much as the words. The words themselves are never written to disk.

## Get an address

A new wallet has one address already, and shows it. This makes another:

```
scarecrow-cli new-address
```

Test network addresses start with `tscrw1`. You can make as many as you like, and all of them come back from the same 24 words.

## Restore it

On a new computer, or after losing the file:

```
scarecrow-cli restore --addresses 5
```

Type the 24 words on one line and choose a new passphrase. `--addresses` says how many addresses the wallet had. If you leave it out, it starts with one, and `new-address` brings back the next one each time. It never overwrites an existing wallet file.

The graphical wallet searches the chain for the addresses you used, so it needs no number.

## Commands

| Command                          | What it does                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| `new-wallet`                     | Makes a wallet and shows its 24 words once                                         |
| `restore [--addresses <number>]` | Rebuilds a wallet from its 24 words                                                |
| `new-address`                    | Makes the wallet's next address                                                    |
| `balance`                        | Shows what you can spend now and what is locked, with the height each part unlocks |
| `send <address> <amount>`        | Sends straw. See [Send straw](/docs/send).                                         |
| `history [--from <height>]`      | Lists your transfers and mining payouts, from a block height on                    |

`balance`, `send` and `history` ask your node, so it must be running. If it keeps its data somewhere other than the default, give the wallet the same `--data-dir` so it can find the node's RPC token. `--wallet <path>` names another wallet file, and `--rpc <url>` another RPC address. These options go before the command.

## Why your keys are safe from quantum computers

Your addresses use ML-DSA-87, the highest level of the signature scheme NIST standardized in 2024 to resist large quantum computers. The first time an address sends, its public key goes on the chain once, so later sends from it are smaller and cheaper.
