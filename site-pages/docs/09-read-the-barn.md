# Read the Barn

The Barn is Scarecrow's block explorer. It shows every block, share, transfer and payout, and anyone can read it without an account. It goes online soon after the test network starts.

It follows the chain by itself, so you can leave a page open and watch. It also works without JavaScript. Then you load the page again to see what is new.

## Home

- **Block height** is the number of the newest block. A block comes about every 2 minutes.
- **The network** has the estimated hashrate, the two difficulties, how many addresses mined in the last day, and how much straw exists so far.
- **New shares** is a strip of the newest shares, one about every 10 seconds. A share that is also a block is yellow.
- **Latest blocks** lists the newest blocks, and who found them.

The hashrate is an estimate from the work found in the last hour. It goes up and down by itself, also when nobody joins or leaves.

## A block

Open a block by its height. Three parts of the page say the most:

- **Confirmations** counts the block itself and every block after it. The more there are, the harder it is to undo.
- **Transactions** lists the transfers in it, with their fees.
- **What it paid** shows the new straw, the treasury's part, and every miner with the amount they got. The finder is one of many: the block pays everyone in [the payout window](/docs/pool). The payouts are locked, and the page names the block at which they unlock.

## An address

Put an address in the search field. You see its balance, what is locked and until when, and everything it received or sent. Balances are public, for your address and for everyone else's. The search field takes a block height and the ID of a block, share or transfer, too.

## The field

The field shows how mining is spread. Each address in the payout window has a bar with its part of the work.

One person can mine with many addresses. So the largest address shows the least that one miner may hold, not the most.

Above the bars is the place for warnings. They have three levels, **Notice**, **Warning** and **Alert**, and come from two causes:

| What is measured                                                | Notice            | Warning           | Alert         |
| --------------------------------------------------------------- | ----------------- | ----------------- | ------------- |
| The largest address's part of the work in the window            | More than 25%     | More than 40%     | More than 50% |
| The hashrate of the last hour, against the 24 hours before that | More than 3 times | More than 5 times |               |

Somebody with more than half of the hashrate could undo recent blocks. A warning doesn't say that anyone is doing it. It says that it's possible, or that something has changed quickly.

Until the payout window is full, about 6 hours after the network starts, no miner's part can be measured, and no surge until there are 24 hours to compare the last hour with, so The field says "Not measured yet" instead of "No warning stands".

On a young network with few miners, warnings are normal.

## The treasury

Its page shows the balance of the account that will pay for the AI's thinking, and what came in each day.
