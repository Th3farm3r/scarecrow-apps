# How the built-in pool pays you

Every block's reward is split among the miners of the last 2,160 shares, about six hours of mining, in proportion to the work in their shares. Nobody runs the pool, takes a fee or holds your coins in between.

## In the wallet

Mining shows your part of the payout window and what the next block pays you. Both grow for about six hours after you start, as your shares fill the window. Activity adds up each day's payouts into one line. In a terminal, `get_share_window` and `get_mining_status` give the same through the [RPC](/docs/rpc).

The Field draws the payout window as farmland: a plot for each miner, as wide as its part, with yours in the first colour. A plot that grows past half of the window turns red, for a miner with more than half of the work could rewrite the chain. Each block rolls in as a bale, numbered, and a bale that paid you has your colour tied round it. Click a plot or a bale to see it, and open it in the Barn. Play and Play fast go back over the last six hours, the last day or everything, and Live comes back to now. On a computer without a graphics card the field may stand still and change with each share, so that it never takes more than a tenth of one processor core. Nothing is drawn while the window is hidden.

## Shares

A share is a proof of work that is easier than a block. The whole network finds one about every 10 seconds, and the share difficulty adjusts to keep it there. Shares link into a chain of their own, the share chain, beside the blocks.

Now and then a share's work is also enough for a block. That block pays everyone in the payout window, not just its finder.

## Uncles

Two miners sometimes find shares at almost the same moment, and only one can be next in the share chain. The other doesn't go to waste: a later share can include it as an uncle, up to three at a time. An uncle earns 80% of its normal weight, and the share that includes it earns the other 20%. A miner far from the others on the network loses little to these races.

### When a block loses

Sometimes two blocks are found at almost the same moment, and only one can stay. The shares that others had already built on the losing block would be lost with it. So they can come back as uncles too, for up to 36 shares, about six minutes. Each earns its miner 80%, as always. The other 20% go to nobody: those coins are never made. If the share that includes such an uncle were paid for it, somebody could make blocks lose on purpose and earn from the uncles.

This rule starts at a share height that is announced with its release. On an ordinary day, on a well-connected network, it burns less than a thousandth of the rewards. The Barn's home page shows how much it was in the last day.

## Why this design

- **Steady pay for small miners.** Alone, a small CPU might wait months for a block. In the pool it is paid in almost every block.
- **Nothing to trust.** Every node checks every share and every payout. There is no operator who could leave with the coins.
- **Hard to cheat.** A share only counts if it builds on the shared chain and on real blocks. Shares mined in secret and released later lose to the chain everyone else built, unless their miner has more than half of all the work: then that chain wins, as in any proof of work. A share that comes a few seconds late, or that was built on a block that lost, can still earn 80% as an uncle. What a large miner can still do is in the [strawpaper](/strawpaper).
