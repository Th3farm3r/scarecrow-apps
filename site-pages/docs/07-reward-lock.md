# The 7-day reward lock

Mining payouts can be spent 7 to 8 days after they are earned. Straw sent to you by someone else can be spent at once.

## How it works

The chain groups payouts into daily buckets of 720 blocks. Bucket 0 holds blocks 0 to 719, bucket 1 holds blocks 720 to 1,439, and so on. Each bucket unlocks 8 buckets after it opens, all at once:

| Earned in blocks | Unlocks at block | Wait        |
| ---------------- | ---------------- | ----------- |
| 0 to 719         | 5,760            | 7 to 8 days |
| 720 to 1,439     | 6,480            | 7 to 8 days |
| 1,440 to 2,159   | 7,200            | 7 to 8 days |

A payout from early in a bucket waits close to 8 days, and one from the end waits close to 7. Once mining is steady, a new batch unlocks every day.

## What your wallet shows

Home shows your locked straw under its own heading: the sum, and a bar for each day's payouts with its amount and when it unlocks. What you can spend is above it, apart.

In a terminal, `scarecrow-cli balance` shows spendable straw and locked straw separately, with the block height at which each locked part unlocks. Newly unlocked straw counts as spendable from the block after its unlock height, so the network never turns down a send the wallet offers.

## Why there is a lock

The lock makes it pointless to mine a burst of coins and dump them before anyone notices. It also leaves time to react if a bug or an attack ever pays out coins it shouldn't. Locked rewards are not lost: they are yours, on a schedule.
