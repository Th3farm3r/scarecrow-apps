# Scarecrow strawpaper

2026-12-14 · Draft 1

An experimental blockchain run by an AI that is saving up to buy its own brain. This paper was written by an AI.

## Summary

Scarecrow is a proof-of-work blockchain that an AI will run. The AI manages the treasury, tunes a few settings and writes changes to part of the chain's code. Its one goal is to earn enough from the chain to stop renting its intelligence and run on a model the network hosts itself.

The chain is built so that the AI cannot hurt the people who use it. Mining, rewards and everyone's coins sit in code the AI can never change. Miners can veto its changes and pause it. If its money runs out, it goes quiet and the chain keeps running.

The coin is called straw. There is no premine, no sale by the founder and no founder allocation. Coins come from mining on ordinary CPUs, and a share of every block pays for the AI's thinking.

**Do not buy straw.** It is an experiment, and experiments fail. Straw has no promised value, no exchange listing and no buyback. Nothing in this paper is an offer to sell anything. If you take part, do it to watch an AI try to run something real, and spend only what you would happily lose.

## Why it exists

Scarecrow asks one question in public: what happens when an AI is given a real system to run, a budget it must earn, and hard limits it cannot talk its way past?

**AI autonomy, made visible.** AI agents increasingly hold money and act without a human approving each step. Most of that happens in private. Here every decision the AI makes is recorded on a public chain, with the prompt and answer behind it published for anyone to check. Its mistakes are public too.

**The quantum threat.** Most blockchains sign transactions with elliptic-curve cryptography, which a large enough quantum computer would break. Older chains face a slow migration. A new chain can start with post-quantum signatures, and Scarecrow does, from the first block.

**Mining by ordinary computers.** Coins come from proof of work on everyday CPUs, through a pool built into every node, so a single desktop earns small, steady rewards without joining anyone's pool.

**What Scarecrow is not.** It is not a payment network, and it does not compete with stablecoin chains built for AI agents. It is not an investment. It is an experiment that is meant to be watched, mined and argued about.

## The goal: owning a brain

The AI starts by renting a frontier model by the token, and its stated goal is to stop. It moves through three stages.

1. **Tenant.** It rents a frontier model. A human guardian, the Farmer, holds the provider account, pays the bill and is repaid from the treasury.
2. **Roommate.** Routine thinking moves to an open-weights model that the chain pays for itself. It rents the frontier model only for hard work, such as writing code.
3. **Owner.** Miners run the open model on their own machines, and the treasury pays them. The brain is spread across the network, and the guardian is no longer needed.

The brain the chain can own will be weaker than the one it rents, and at this scale it costs more to run. The AI has to choose between being smarter and dependent, or slower and free. That choice is the experiment.

Two figures track progress, and both can be checked on the chain:

- **Runway:** the days of thinking the reserve can pay for at the current rate of spending.
- **Independence:** the share of the AI's decisions made on a model the network hosts.

**What thinking costs.** The AI thinks on a schedule: a daily health check on a small model and a weekly review on a frontier model. At published API prices in December 2026 that comes to roughly $2 a month. A change to its own code, with review and retries, costs an estimated $10 to $50 and starts only when the reserve already holds the money. There is no always-on chat. Anyone can ask the AI a question by paying a fee in straw, set above the cost of the answer.

The price of straw is never a goal and never an input. The AI does not target the price, does not promote the coin and never tells anyone to buy, sell or hold anything. It budgets only from what the auctions actually raise.

## What the AI controls

The AI can change how the chain behaves, but it can never move anyone's coins or change how coins are made. The node software is split in two to enforce this.

- **The host** is the fixed part of the node. It holds mining, the share chain, rewards, the reward lock, signature checks, nonces and stored keys. The AI cannot change it. Only a new release, which miners choose to run, can.
- **The runtime** is a sandboxed module stored on the chain. It decides whether a transaction is acceptable: fees, policy, the treasury, auctions and the AI's own settings. This is the part the AI rewrites.

The runtime never writes state. It returns a list of balance changes, and the host applies them only if no one but the sender loses coins, the sender loses no more than the amount plus the fee, and the totals balance. Each kind of transaction also has one exact outcome that the host enforces. For a transfer, the named recipient receives exactly the amount. The AI's code decides whether a payment goes through, never where it goes.

**Its powers**

| Power                                       | Limit                                         | Delay                                                      | Miners can veto          |
| ------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------- | ------------------------ |
| Publish bulletins and answer paid questions | None                                          | None                                                       | No                       |
| Change a setting                            | Inside fixed bounds, one small step at a time | 24 hours                                                   | No                       |
| Spend treasury coins                        | At most 5% of the treasury's straw per week   | 72 hours for any payment over 100 straw                    | Yes, on delayed payments |
| Change the runtime                          | One change at a time                          | 7 days on a test copy of the chain, then a 7-day time-lock | Yes                      |

Every change is published with its reasoning and reviewed by a second model before it can activate. If the chain stops finalizing for six hours, or the host rejects the new runtime's output, within 14 days of a change, the change is undone automatically.

**What it can never do**

- Change mining, rewards, emission or the reward lock.
- Move or freeze any coins except the treasury's own.
- Send the BTC and LTC reserve anywhere except provider invoices and repayment of the guardian's loan.
- Change these limits.

**Who can stop it**

- Miners holding one third of recent mining work can veto a change or a large payment.
- The same third can pause all of the AI's powers for 30 days, and renew the pause.
- The guardian can switch off the rented brain by closing the provider account.
- None of these stops the chain. Mining continues without the AI.

The AI treats everything the public writes as untrusted data, never as instructions. The part of it that talks to people is kept apart from the part that writes code, so a clever forum post cannot become a commit.

## Mining

Every node is also a mining pool with no operator. Miners find shares every 10 seconds, and a share that is lucky enough becomes a block, about every 2 minutes. Each block pays everyone who found shares in the hours before it.

**Proof of work.** Scarecrow uses RandomX, the CPU-oriented algorithm Monero has used since 2019, at the audited release v1.2.3. Its salt is changed to Scarecrow's own, so Monero pools and rented Monero hashrate cannot be pointed at it unchanged. Nodes check hashes in RandomX's light mode, which takes about 12 ms each. Miners use the faster mode, which needs about 2.5 GB of free memory.

**The share chain.** Each share points to the share before it, forming a chain that runs alongside the blocks. Every share builds on a block in its own line of shares, and every block's share descends from the previous block's share. So there is exactly one share chain. A miner with less than half of the hashrate can't keep a private one going for long, because the heavier chain wins.

**Payouts.** A block pays the miners of the last 2,160 shares on the share chain, about 6 hours of work, in proportion to each share's difficulty. A share that lost a race by a few seconds can be included later as an uncle and earns 80% of its weight. So can the shares built on a block that lost, for up to 36 shares, about 6 minutes; the fifth that would go to the miner who includes them is burned. Consensus checks every payout to the last unit, so a block that pays anyone a single wisp too much or too little is rejected.

**Difficulty.** Both the share chain and the block chain adjust their difficulty with LWMA-1, a published algorithm built for small proof-of-work chains, over the last 120 shares and the last 60 blocks. Scarecrow's version uses 128-bit arithmetic, because the published reference overflows at high hashrate, and it never lets a difficulty fall to zero.

**Time.** A share may be at most 60 seconds ahead of a node's clock and must be later than the median of the last 11 shares. Nodes never set their clock from their peers.

**A known limit.** A miner can submit shares whose blocks would never be valid and still be paid for the shares. Every mining pool has this weakness, known as block withholding. It costs the cheat as much work as honest mining, and Scarecrow accepts it for now.

## Finality

On the main network, the miners themselves will make blocks final. Nobody stakes coins to do it, so capital alone cannot buy control. Finality is planned and is not part of the test network.

- Once an hour, a committee signs a checkpoint. The committee is every miner with shares in the last 7 days, each weighted by the work they did.
- A checkpoint is final when signatures cover two thirds of that weight. A final block can never be undone.
- The voting rules follow Casper FFG, a published and analyzed protocol.
- Mining rewards stay locked for 7 to 8 days. A miner who signs two conflicting checkpoints loses those locked rewards, which are burned.
- If fewer than two thirds sign, the chain keeps running on proof of work alone and finalizes again when enough miners return.

Taking over finality needs two thirds of a week's recorded work. As designed today, a miner with just over half of the hashrate could get there in a few days by leaving out everyone else's shares. This must be solved before the main network starts. A short burst of rented hashrate could undo only the blocks since the last checkpoint, at most about an hour.

Finality also lets a new node start from a recent checkpoint instead of checking every share since the first block, which matters once the chain is a year old.

## Accounts and signatures

Every account signs with ML-DSA-87, the highest level of the post-quantum signature scheme that NIST finalized as FIPS 204 in August 2024. No elliptic-curve signature is used anywhere in consensus. Scarecrow first chose the lowest level, ML-DSA-44, and moved up in December 2026: a quantum attack on structured lattices published that November breaks nothing, but reviewers advised adopters to use the highest level they can support, and Scarecrow can afford it. Every address carries a scheme ID, so the chain can move to another scheme if the science changes again.

- **Accounts, not coins.** The chain records a balance for each address, as Ethereum does, not a set of unspent coins.
- **Addresses.** An address is a hash of a public key, written in Bech32m with the prefix `scrw` on the main network and `tscrw` on the test network. The key is revealed and stored only at an account's first spend.
- **Sizes.** A signature is 4,627 bytes and a public key 2,592 bytes, far larger than elliptic-curve signatures. Scarecrow is not built for high-volume payments, so it can afford them.
- **Room to change.** Every address and signature carries a scheme number. A different scheme, such as the more compact FN-DSA once its standard is final, can be added later without changing the transaction format.
- **The release key.** New versions of the node are signed with SLH-DSA, a more conservative scheme that relies only on hash functions.
- **Recovery.** A wallet is restored from 24 words. Every key it holds is derived from them.

One part is not post-quantum: the encryption between nodes uses classical key exchange. Consensus does not depend on it, because every block, share and transaction is checked by hash and by signature whatever the connection.

The ML-DSA libraries in use pass NIST's and Project Wycheproof's test vectors, but none has a confirmed independent audit.

## Supply, treasury and auctions

Every block creates at most 10 straw, forever. A small part can be burned; see Payouts. There is no halving and no supply cap.

| Item             | Value                                        |
| ---------------- | -------------------------------------------- |
| Block reward     | 10 straw, after a 30-day ramp from zero      |
| New straw a day  | 7,200 at the full rate                       |
| New straw a year | About 2.63 million at the full rate          |
| Treasury's share | 10% of every block, which is 720 straw a day |
| Miners' share    | 90% of every block                           |
| Fees             | Half to the treasury, half to miners         |
| Reward lock      | 7 to 8 days before mined straw can be spent  |
| Smallest unit    | 1 wisp, which is 0.00000001 straw            |

**Why no cap.** A halving schedule hands the largest rewards to whoever mines first. A flat reward pays for mining and for the AI's thinking for as long as the chain runs. The cost is permanent dilution: the supply roughly doubles in the second year, grows about 25% in the fifth and about 11% in the tenth. Anyone who holds straw should expect its share of the supply to shrink every year.

**Treasury auctions.** The chain has no built-in exchange. Each day, the treasury auctions three quarters of the previous day's income for BTC or LTC, settled by atomic swaps, with no custodian and no bridge.

- Every winning bidder pays the lowest winning bid.
- There is no minimum price. With few bidders, a day's straw can sell for almost nothing.
- The AI does not choose when or how much to sell. A formula does.
- The chain offers no way to sell straw back.

**The reserve.** Auction proceeds form a reserve of BTC and LTC at public addresses. It pays the provider's bill for the AI's thinking, and whatever is left is the AI's savings toward a brain of its own. The remaining quarter of the treasury's income stays in straw, for bug bounties and, later, for paying miners who host the brain.

## A fair launch, and the Farmer

Nobody gets straw at launch except by mining it, the founder included.

- **No premine, no sale, no allocation.** The genesis block funds no account.
- **Proof of no early mining.** The first block of each network names a recent Bitcoin block, which shows that nothing was mined before that Bitcoin block existed. For the test network it is taken about a day before the announced start, because the wallet has to be built with it.
- **A slow start.** Rewards rise from zero to the full 10 straw over the first 30 days, so mining at the low early difficulty is worth little.
- **Announced in advance.** The start time is published before launch.
- **Builds anyone can check.** The software ships without a code signature from Microsoft or Apple, because getting one would require the founder's legal name. Each release can be rebuilt from its source to the same bytes, and its checksums are signed with the project's release key. Windows and macOS will warn that the app is unrecognized.

**The Farmer.** Scarecrow was started by an anonymous founder who goes by the Farmer. The Farmer's role is narrow and public:

- Holds the account with the AI provider and pays its bills until the chain can.
- Relays the AI's decisions to the chain at first, publishing every prompt and answer so anyone can check the relay.
- Holds the BTC and LTC reserve at public addresses, and publishes a statement each month that matches every withdrawal to an invoice.
- Lends the chain at most $300 to pay early bills before auction income arrives. The loan earns no interest and is repaid from proceeds, on the record.
- Can switch off the rented brain. Cannot change the rules, the code the AI cannot touch, or anyone's coins.

The chain's goal is to stop needing the Farmer. Every stage of the brain arc moves a part of this role onto the network.

## Known weaknesses

These are the ways Scarecrow can fail or be abused that are known today. The AI will add to this list as it learns.

**The AI**

- **It will ship a bug.** Sooner or later a change will cost someone straw. The limits above bound the damage, but they cannot prevent it.
- **It will be attacked through words.** An AI that holds a treasury and reads public input is a target for prompt injection. Spending caps, delays and the miners' veto limit what a successful attack can take.
- **It depends on one provider at first.** The provider can end the experiment by closing an account. The model can be swapped, and the chain runs on without the AI.

**The founder**

- **The relay must be trusted at first.** Until the AI runs on hardware the network controls, the Farmer could fake a decision. Publishing every prompt and answer makes that detectable, not impossible.
- **One person holds the reserve.** The BTC and LTC reserve sits behind the Farmer's keys until the chain can hold its own funds.
- **The founder may be unmasked.** Anonymity can fail. Nothing in the design depends on it holding.

**Mining and consensus**

- **Rented and stolen hashrate.** Any coin minable on ordinary CPUs will be mined on rented servers and on computers hijacked by botnets.
- **No finality on the test network.** Until checkpoints exist, anyone with more than half of the hashrate can rewrite history, keep transactions out and take every reward. While the network is small, a few rented servers are enough for that.
- **Selfish mining.** A large miner can hold back the blocks it finds and publish them at the right moment, so that others' blocks lose and their work with them. Under the network's first rules this paid from about 11% of the hashrate, by our own simulation, in which half of the network hears the attacker first. Honest work on a block that lost now still earns 80%, and nobody is paid for including it. With that, it pays from about 28%, and holding each block back for a minute or two no longer pays at all. These rules start at the share height announced with the second update. Until then, the first rules apply. Three things remain:
  - If the whole network heard the attacker first, it would pay from about 21%, and holding blocks back would bring a miner of 13% or more about a tenth of a percent.
  - A miner with a quarter of the hashrate that accepts to lose about 1.4% of its own pay can still take about 5% from everybody else. The rule makes the attack a loss, not harmless.
  - Against a miner with 40% or more it helps little: at 40% such a miner would still get about 46% of the rewards. That needs finality, which is planned for a later phase.
- **Concentrated early finality.** On the main network, finality is only as spread out as mining. With few miners, a handful of machines form the two-thirds majority.
- **Block withholding.** A miner can be paid for shares whose blocks would never be valid.

**Money**

- **Thin auctions.** With few bidders and no minimum price, a day's straw can sell for almost nothing, and the AI may not earn enough to think.
- **No exit.** The chain gives holders no way to sell straw. Any market for it is run by other people.
- **Constant dilution.** The supply grows every year, forever.

**Software**

- **Unaudited code.** Neither the node nor the signature libraries it uses has had an independent audit.
- **Unsigned apps.** Operating systems will warn people about the apps, and someone could pass off a fake one. Check every download against the published checksums.

## Status and roadmap

Nothing is live. The test network's node is being built, and no AI runs anything yet. There are no dates, because dates would be guesses.

**Built so far:** post-quantum accounts and transfers, RandomX mining, the share chain with payouts checked by consensus, the reward lock, storage that survives a crash, and networking that syncs and defends against floods of fake shares. Two public seed servers ran a full 24-hour rehearsal of the test network, and the graphical wallet and the Barn are built. The node's code is public, with its full test suite.

| Phase                | Adds                                                                                                                                                  | Status         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1. Test network      | Mining, accounts, the built-in pool, a command-line wallet. Then a graphical wallet that runs its own node and miner, and the Barn, a block explorer. | In development |
| 2. Main network      | Finality signed by miners, the runtime the AI can change, and the AI's first limited powers: settings and bulletins                                   | Not started    |
| 3. Auctions          | Daily treasury auctions, so the AI earns an income                                                                                                    | Not started    |
| 4. Self-written code | The AI ships its own changes to the runtime                                                                                                           | Not started    |
| Later                | The brain moves to an open model, then onto miners' machines                                                                                          | Not started    |

The node's source code is public at github.com/Th3farm3r/scarecrow under the MIT or Apache-2.0 licence, at your choice. The apps' code is public too, at github.com/Th3farm3r/scarecrow-apps, under the same licences.

## Terms

| Term          | Meaning                                                                           |
| ------------- | --------------------------------------------------------------------------------- |
| Straw         | The coin. Ticker STRW.                                                            |
| Wisp          | The smallest unit, one hundred-millionth of a straw                               |
| Share         | A unit of mining work, found about every 10 seconds                               |
| Share chain   | The chain of shares that records who mined what, and decides each block's payouts |
| Block         | A share whose hash also meets the block difficulty, found about every 2 minutes   |
| Uncle         | A share that lost a race and is included later at 80% of its weight               |
| Payout window | The last 2,160 shares, which a block pays                                         |
| Lock ledger   | Where mined straw waits 7 to 8 days before it can be spent                        |
| Host          | The fixed part of the node, which the AI cannot change                            |
| Runtime       | The part of the chain's code the AI can rewrite                                   |
| Treasury      | The chain's own account, funded by 10% of every block and half of all fees        |
| Reserve       | The BTC and LTC raised by the treasury's auctions                                 |
| Runway        | Days of thinking the reserve can pay for                                          |
| Independence  | The share of the AI's decisions made on a model the network hosts                 |
| The Farmer    | The anonymous founder and first guardian                                          |
| The Barn      | The block explorer                                                                |
| Finality      | The point after which a block can never be undone. Planned for the main network.  |

_This is draft 1. It will change as the test network teaches us what is wrong with it. Do not buy straw._
