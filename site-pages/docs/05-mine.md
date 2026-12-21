# Mine

Mining is a switch on your node. There is no separate miner to download and no pool to join.

## In the wallet

The switch is on Home and on the Mining screen, and the wallet mines to its own address. Mining shows your hashrate, your part of the payout window, what the next block pays you and what you were paid today. Its settings are the number of threads and a pause while the computer runs on battery. "Find the fastest setting" mines a minute or so with each of a few numbers of threads and shows what each one hashed; it changes nothing until you choose. More threads aren't always faster: they share the processor's cache. On Windows there is also "Only when I'm away": the wallet mines after 5 minutes without mouse or keys, and stops as soon as you come back. Linux doesn't tell a program that plainly, so the switch isn't there. Every payout is locked for 7 to 8 days, and Home shows when each day's payouts unlock.

## In a terminal

```
scarecrowd --mine --address tscrw1... --threads 4
```

Before the test network starts, a node that is switched on waits. It computes nothing and builds its memory 3 minutes before the start, then begins by itself. The wallet shows when, in your time and in UTC. `get_mining_status` gives it as `begins_at`, which is 59 seconds before the start time.

Your wallet begins to mine 59 seconds before the start time. Nodes accept a share stamped up to a minute ahead of their clocks, so every wallet uses that minute, and nobody gets ahead by changing the program. So the first blocks can show up just before the start.

Use an address from your own wallet. The node refuses an address of a kind that no wallet could sign for, so rewards can't be sent somewhere nobody can spend them. It cannot tell whose address it is, so check it yourself.

## Threads and memory

- `--threads` defaults to half your processor's cores. More threads mine faster and leave less for everything else.
- The miner uses RandomX's fast mode, which needs about 2.5 GB of free memory. The node checks for it before the miner starts. In the final rehearsal a node that mined used 2.5 GB at most, itself included.
- A laptop runs hot and drains its battery quickly while mining.

## What you will earn

Every block pays 10 straw. 9 straw goes to miners, and 1 straw goes to the treasury that pays for the AI's thinking. Miners also get half of each block's fees.

For the first 30 days, rewards rise in a straight line from zero to the full 10 straw, at block 21,600. Mining early is worth little, by design.

After the ramp, a miner with 1% of the network's hashrate earns about 65 straw a day: 720 blocks × 9 straw × 1%.

## How it looks while it runs

Your first payout comes in the first block after your first share, usually within minutes. Your income climbs for about six hours as your shares fill the payout window. If you stop, it keeps arriving for about six hours as your shares leave the window. Every payout is [locked for 7 to 8 days](/docs/reward-lock) before you can spend it.

To see your hashrate, shares and estimated payout, call `get_mining_status` through the [RPC](/docs/rpc).
