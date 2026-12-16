# Send straw

One command sends straw:

```
scarecrow-cli send tscrw1... 25
```

The wallet asks for your passphrase, signs the transfer and hands it to your node. It usually goes into the next block, about 2 minutes later. **A send cannot be undone**, and the command does not ask again. Check the address before you type the passphrase. The graphical wallet shows you everything once more before it sends.

## Amounts

One straw is 100,000,000 wisps, so amounts go to 8 decimal places: `25`, `0.5` and `0.00000001` are all valid.

## Fees

The fee is 100 wisps per byte of the transfer, and the wallet works it out for you:

| Transfer                                                           | Size         | Fee                |
| ------------------------------------------------------------------ | ------------ | ------------------ |
| First send from an address, which puts its public key on the chain | About 3.8 KB | About 0.0038 straw |
| Every later send from it                                           | About 2.5 KB | About 0.0025 straw |

Post-quantum signatures are larger than the ones most chains use, which is why the fees are counted in thousandths of a straw rather than smaller. Half of each fee goes to the miners and half to the treasury.

## One address pays

A transfer takes its straw and its fee from a single address. If you hold 100 straw on one address and 50 on another, you cannot send 120 at once. Send some from one of your addresses to the other first.

## Several sends in a row

You can send again before the last transfer is in a block. Your node keeps them in order and miners include them in order.
