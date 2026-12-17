# Make a wallet and keep it safe

Your wallet is 24 words. Whoever has them can spend your straw, and nobody can give them back if you lose them: not the Farmer, not the Scarecrow, not this software.

## Create one

The graphical wallet leads you through it. In a terminal:

```
scarecrow-cli new-wallet
```

1. Choose a passphrase. It locks the wallet file on this computer.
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
