# Mine

Mining is a switch on your node. There is no separate miner to download and no pool to join. The graphical wallet has the switch on its Mining screen. In a terminal:

```
scarecrowd --mine --address tscrw1... --threads 4
```

Before the test network starts, a node that is switched on waits. It computes nothing and builds its memory 3 minutes before the start, then begins by itself. The wallet shows when, in your time and in UTC. `get_mining_status` gives it as `begins_at`.

Use an address from your own wallet. The node refuses an address of a kind that no wallet could sign for, so rewards can't be sent somewhere nobody can spend them. It cannot tell whose address it is, so check it yourself.

## Threads and memory

- `--threads` defaults to half your processor's cores. More threads mine faster and leave less for everything else.
- The miner uses RandomX's fast mode, which needs about 2.4 GB of memory on top of the node's.
- A laptop runs hot and drains its battery quickly while mining.

## What you will earn

Every block pays 10 straw. 9 straw goes to miners, and 1 straw goes to the treasury that pays for the AI's thinking. Miners also get half of each block's fees.

For the first 30 days, rewards rise in a straight line from zero to the full 10 straw, at block 21,600. Mining early is worth little, by design.

After the ramp, a miner with 1% of the network's hashrate earns about 65 straw a day: 720 blocks × 9 straw × 1%.

## How it looks while it runs

Your first payout comes in the first block after your first share, usually within minutes. Your income climbs for about six hours as your shares fill the payout window. If you stop, it keeps arriving for about six hours as your shares leave the window. Every payout is [locked for 7 days](/docs/reward-lock) before you can spend it.

To see your hashrate, shares and estimated payout, call `get_mining_status` through the [RPC](/docs/rpc).
