# Decisions

Questions the specification, "Scarecrow apps handoff" revision 4, leaves open,
with the default taken. A line "Ruled" gives the answer once there is one. The node's own questions are in its repository.

## Open questions

### Q1. The node's crates have no release tag yet (A0, 2026-12-15)

`sc-primitives`, `sc-crypto` and `sc-wallet` are to come from the node's
repository, pinned to a release tag. The first tag is made on launch day.
Default: until then they are pinned to a full commit ID of the node's `main`,
and moved to the tag once there is one. Since A2 that is `600516f`, the commit
that finished A1. `cargo deny` allows that repository and no other.

Ruled 2026-12-16: accepted until the release, then the release tag.

### Q2. Some colours miss the contrast that WCAG AA asks (A0, 2026-12-15)

The tokens are to have exact values, and the contrast is to meet WCAG AA in
both themes. Text needs 4.5 to 1, and the edge of an input 3 to 1. Measured,
these fall short:

| Pair                           | Contrast | Needed            |
| ------------------------------ | -------- | ----------------- |
| Light: `good` on `bg`          | 4.34     | 4.5 as text       |
| Light: `field-line` on `bg`    | 2.56     | 3                 |
| Light: `field-line` on `panel` | 2.83     | 3                 |
| Dark: `field-line` on `panel`  | 2.74     | 3                 |
| Light: `straw` on `bg`         | 1.66     | 3 as a focus ring |

Default: the values are unchanged. `good` is used on cards and fields only,
where it passes. The focus ring is drawn twice, in straw and in ink (Q3).

Ruled 2026-12-16: `field-line` becomes `#6b7972` in dark and `#7d8984` in
light, which pass on every ground.

### Q3. The focus ring (A0, 2026-12-15)

The mockup draws it in straw. On the light theme it is close to invisible.
Default: a straw ring with an ink ring inside it, in both themes. The larger
contrast of the two is above 3 to 1 on every ground, and a test checks it.

### Q4. Tokens the table leaves out (A0, 2026-12-15)

The mockup uses a few colours that the table does not name. Default: `nav-ink`
and `nav-active-ink`, the text on the sidebar and on its current item, are
taken from the mockup, and `on-straw` and `chart-area` from the table's notes.

### Q5. URLs that are in a bundle but never requested (A0, 2026-12-15)

The test on built bundles is to fail on any URL to a third party. React and
Next.js put some in every bundle: names of XML namespaces, help links inside
error messages, and one copyright note. Default: `ci/third-parties.mjs` lists
those, each with its reason, and fails on everything else. A listed URL still
fails where a page would load it, such as in a `src`.

### Q6. The website's folder (A0, 2026-12-15)

The table says `site/` is already here, but the repository did not exist.
Default: the website's current files are copied in, without the script that
deploys them, which is about the Farmer's server. The website keeps its own
fonts and colours: "one source" is asked of the two apps.

Ruled 2026-12-16: accepted. The deploy script holds server details and stays
out of the repository.

### Q7. TypeScript 6, not 7 (A0, 2026-12-15)

TypeScript 7 is the newest, and it is a rewrite. Default: 6.0.3, the last of
the line before it, as the careful choice beside Next.js, which checks types
when it builds. Version 7 has not been tried.

### Q8. The indexer's tests use more of the node's crates (A2, 2026-12-16)

The page names three crates to take from the node. The tests also need a
network of nodes that splits and heals, so they use `sc-net`, `sc-node`,
`sc-chain`, `sc-sharechain` and `sc-pow`, from the same commit, as test dependencies. Nothing of
them is in the indexer. The stand-in for RandomX is written here again: the
node keeps its own outside of every crate.

### Q9. What the Barn knows of lost branches (A2, 2026-12-16)

The page asks for best-chain shares and their uncles, and says that a block
from a losing branch never appears as part of the chain. Default: the database
holds the best chain and nothing else. A lost block is there only if a later
share includes it as an uncle, and then as an uncle. Its transactions are gone
until another block has them. Searching for any other lost share finds
nothing.

### Q10. The treasury's activity (A2, 2026-12-16)

The page lists an address's activity as transfers, payouts and lock releases.
The treasury's part of each block is none of these, and without it the
treasury's sum would not equal `get_account`. Default: it is a kind of its own,
`treasury`.

### Q11. The indexer shows what its node has (A2, 2026-12-16)

If the node starts again from nothing, the Barn goes back to the genesis block
with it and grows as the node syncs. Default: that is right, because the
database and `get_account` must agree. Whoever runs the Barn lets a new node
sync before the indexer follows it.

### Q12. After a reset of the network (A2, 2026-12-16)

The indexer does not delete a database by itself. If the node's genesis block
is another, or the tables have another version, it stops and says to start it
once with `--rebuild`. That empties the database in one transaction, so the
site can stay connected.

### Q13. What a rebuild can and cannot bring back (A2, 2026-12-16)

A rebuild is to give the same contents, but the chain keeps no trace of a
reorganization. Default, confirmed in the ruling of 2026-12-16: warnings are
worked out from the best chain and the timestamps of its shares, so a rebuild
gives the same ones. Reorganizations deeper than 3 blocks have a table of their
own, which a rebuild leaves alone. It is emptied if the node's genesis block is
another. The indexer records the reorganizations it sees: one that happens and
is undone while the indexer is off is not there.

### Q14. When a surge can be measured (A2, 2026-12-16)

Ruled 2026-12-16: not before the chain has 25 hours of shares, counted from the
share after the genesis share. The warnings about one miner's part begin with
the first full payout window. In both, the time is the latest timestamp on the
chain so far. Default for what is left open: if the 24 hours have no shares at
all, there is no average and no surge.

### Q15. A warning for each level and cause (A2, 2026-12-16)

A miner who goes from a fifth of the window to more than half passes three
levels, and the hashrate can surge at the same time. Default: each level of
each cause is raised, cleared and stored by itself, and the current level is the
highest that stands. The part is always the largest miner's. If the largest
changes while a warning stands, the warning goes on, and its address is the one
that reached the peak.

### Q16. The thresholds' file (A2, 2026-12-16)

The thresholds are to be in one place in the indexer's configuration. Default:
`barn/indexer/warnings.json`, which is built in, and `--warnings <file>` reads
another file of the same form. With other thresholds the indexer judges the
whole history again when it starts, so the history always fits them.

### Q17. How much the API and the event stream give one address (A3, 2026-12-16)

The page asks for a rate limit per IP address and names none. Default: 120
requests a minute, and as many at once after a pause. An IPv6 address counts as
its whole /64, which one person usually has. The answer past the limit is 429
with `Retry-After`. One address may keep 10 event streams open, and the Barn
2,000 in all. Pages have no such limit in the Barn itself: nginx allows 20
requests a second there.

Ruled (2026-12-16): count the visitor, not Cloudflare. nginx takes the visitor's
address from `CF-Connecting-IP`, and believes it only from Cloudflare's ranges.
`barn/web/test/nginx.test.mjs` runs the site's own nginx file to show it.

### Q18. What the API's fields are called (A3, 2026-12-16)

Default: as in the node's own RPC where the same thing is meant, with amounts
as strings of wisps, so that no program rounds them. Times are Unix seconds.

### Q19. The estimated hashrate (A3, 2026-12-16)

Default: the work of the shares of the last hour, divided by the hour. The
hashrate warnings measure it in the same way, so the two never disagree.

### Q20. When the node does not answer (A3, 2026-12-16)

Balances, difficulties and the payout window come from the node. Default: if it
is away, the pages still show the Barn's records and say what they cannot know.
They never put a sum of their own in its place.

### Q21. One thing is kept in the browser (A3, 2026-12-16)

The Barn has no cookies. Default: the choice of the light theme stays in the
browser's `localStorage`. It is never sent to the server.

### Q22. The banner names the strongest warning only (A3, 2026-12-16)

Two causes can stand at once. Default: the banner shows the stronger one and
links to The field, which shows both.

### Q23. No access log (A3, 2026-12-16)

The page does not name logs. Default: the Barn's nginx site keeps none, so no
list of who looked up which address exists on the server. Errors are logged.

Ruled (2026-12-16): the Barn's footer says so, and that Cloudflare may keep some.
The same test shows that nginx writes none, though its own default would.

### Q24. How the bundled node is started (A4, 2026-12-16)

The page allows Tauri's shell plugin for the sidecar only. Default: no plugin at
all. The native side starts `scarecrowd` itself, from the folder of the
wallet's own program, so the interface has no way to start anything.

The node's RPC gets a free port on 127.0.0.1 at each start, so it never meets
another node's. The node is stopped by ending its process: its database is
whole after every commit, and a test kills it. If the wallet itself was killed
and left its node behind, the next start ends that one first, after making sure
that the process is the node of this folder. A node that ends is started again,
later each time.

Since group 12 of the audit (Q84), a node also ends with a wallet that is
killed or crashes, on Linux and Windows: the next start's check stays, for a
node that could not be tied.

### Q25. One transfer spends from one address (A4, 2026-12-16)

The chain has accounts, so a transfer takes from one address, while the wallet
shows one balance for all. Default: the first address that holds enough, fee
included. If none does, the wallet says what the most is. It never sends
several transfers for one.

Ruled (2026-12-16): fine for now. The wallet says what the largest address holds,
and that straw must be moved to one address first. Moving it between one's own
addresses can come later.

### Q26. What is reviewed is what is sent (A4, 2026-12-16)

Default: the native side keeps the transfer that was reviewed, and the command
to send takes no parameters. Nothing in the interface can change the recipient
or the amount in between. Locking forgets it.

### Q27. A transfer that is not in a block yet (A4, 2026-12-16)

Default: the wallet keeps it signed, and gives it to the node again if the
node was restarted or a longer branch replaced its block. If the node refuses
it, the activity says why, and its straw counts as spendable again.

### Q28. When the wallet locks (A4, 2026-12-16)

After the time in the settings, 15 minutes at first, and when the computer
slept. No system tells every program in time that it goes to sleep. Default:
the wallet notices on waking that the clock jumped by more than 30 seconds, and
locks within 5 seconds. Mining goes on while the wallet is locked, as it needs
no key.

### Q29. When the miner runs (A4, 2026-12-16)

It needs the node to be synced, at least one peer, the memory, and mains power
while "pause on battery" is on. Without a peer it would only build a branch of
its own. A synced node that falls behind for less than a minute counts as
synced, since it does so whenever another miner finds a block. A miner that
ends by itself is not started again, and the wallet shows the reason. On the
person's own node, the wallet stops only the mining that it started.

### Q30. Payouts in the activity (A4, 2026-12-16)

A miner is paid in almost every block. Default: the payouts of one day are one
entry. Days are in UTC, as the chain's lock periods are.

### Q31. The recovery phrase after the first run (A4, 2026-12-16)

The page says that the phrase is shown once, at creation, and is never stored.
The wallet's file holds the random bytes behind it, encrypted with the
passphrase, as in the command-line wallet. Default: Settings can show the
phrase again, after the passphrase.

### Q32. The node's commit (A4, 2026-12-16)

The wallet's tests found three things in the node: sync slowed by far by shares
it could not use yet, a search by height that walked the whole chain, and no
reason given when the port was taken (Q131 to Q133 there). The apps now take
the node's crates from `7730051`, which has the corrections. None changes a
rule of the chain.

### Q33. A stand-in for the node in tests (A4, 2026-12-16)

`testing/local-network` holds the local network that the Barn's and the
wallet's tests share, and a stand-in for `scarecrowd`: the real node with the
real RPC, and a stand-in for RandomX. So a wallet can sync, mine, be paid and
send within a test. One more test runs the wallet with the real `scarecrowd`,
which `wallet/build-node.sh` builds from the commit in `Cargo.toml`.

### Q34. What a locked wallet shows (A5, 2026-12-16)

The page has Home with the balance, and the mockup asks for the passphrase when
something is sent. Default: a locked wallet shows balances, addresses and
activity, and mines. It asks for the passphrase for what needs a key: sending, a
new address, the phrase. A button on Home locks and unlocks it.

### Q35. Where the interface differs from the mockup (A5, 2026-12-16)

- The mockup says of the words "They are shown once." Settings can show them
  again (Q31), so the sentence is left out.
- The mockup's "Shares found today" is "since it started": the node counts them
  from the start of the miner, and the chain does not say who found a share
  that was not used.
- "Test network" stands in the sidebar, and beside the title or the balance on
  each screen with amounts.
- Home has a button to lock the wallet, which the mockup lacks.

Ruled (2026-12-16): these stand. The first run says: "Write them down now, on
paper. You can see them again in Settings, with your passphrase."

### Q36. How amounts are shortened (A5, 2026-12-16)

Home and Mining show amounts for a glance: 2 places from 100 straw on, 4 from 1
straw on, and all 8 below. Default: the rest is cut off and never rounded up, so
that nobody is shown straw that is not there. The review, the activity and a
pointer held over the balance show every place.

### Q37. Two wallets at once (A5, 2026-12-16)

Two programs on one folder would each end the other's node. Default: a second
start shows the window of the first and ends. The first holds a lock on a file,
and listens on a port of 127.0.0.1 where a connection can do nothing else.

### Q38. A desktop without a tray (A5, 2026-12-16)

On Linux the tray is a library of the system, which some lack. Default: the
wallet runs without it, and then closing the window cannot keep the node
running. Some desktops have the library and show no tray. There, starting the
wallet again brings its window back. Closing the window a second time, without
an answer, ends the wallet, so that a window that hangs can be closed.

### Q39. The checksums on the About screen (A5, 2026-12-16)

Default: the SHA-256 of the programs that run, read from the disk at that
moment. The list that comes with a release must name these files too, beside the
packages. A program that was changed could of course lie about itself: the check
before installing is the one that counts, and the docs should say so.

### Q40. "Check for updates" (A5, 2026-12-16)

Default: one request to GitHub's public API for the newest release, only when the
button is pressed. (Q82 changed this: the list of releases, pre-releases
with them, compared as SemVer compares versions.) It carries `scarecrow-wallet` as the name of the program, no
version and nothing about the computer. The wallet downloads nothing: it links to
the page of the releases.

### Q41. Links out of the wallet (A5, 2026-12-16)

The page asks for links to the strawpaper, the docs, the Barn and the source.
Default: the interface names one of these, and the native side knows the
addresses, so the interface can open no other. The strawpaper has no public
address yet, so its link is missing.

Ruled (2026-12-16): it will be at `https://donotbuystraw.com/strawpaper`, a page
of the website beside `/docs`. The page is online since 2026-12-17, and the
wallet links to it.

### Q42. When newly unlocked straw can be spent (A5, 2026-12-16)

Home names the height from which it can be spent, which is one past the height
at which it unlocks. The days until then are counted at 2 minutes a block.

Ruled (2026-12-16): Q34, Q36 to Q40 and Q42 stand.

### Q43. How the Linux packages are made (A6, 2026-12-16)

Tauri's own packager fetches its tools without a checksum, writes the time and
its own mark into what it packs, and so gives other bytes each time. Default:
two short scripts in `wallet/release/linux`, run in the same container image as
the node's release. Debian's packages come from one day of its archive, and
every other download is checked against its SHA-256. The AppImage still uses
linuxdeploy and Tauri's script for GTK, at fixed versions.

Both packages hold the same two programs, byte for byte, so the checksums on the
About screen can be compared whichever package was taken. The node's is the
program of the node's own release: the build runs the release script of that
repository, at the commit that `Cargo.toml` names.

### Q44. Which Linux systems (A6, 2026-12-16)

The page names the two formats and no systems. Both packages are tried on clean
systems in containers without a network: the .deb on Debian 12 and 13 and Ubuntu
22.04 and 24.04, the AppImage on those and Fedora 43. Older systems are not
supported: the programs need glibc 2.34, and the AppImage's libraries 2.35.

### Q45. The names of the packages (A6, 2026-12-16)

Default: `scarecrow-wallet-<version>-linux-x86_64.AppImage`,
`scarecrow-wallet_<version>_amd64.deb` and
`scarecrow-wallet-<version>-windows-x86_64-setup.exe`. The wallet starts at
version 0.1.0, as the node did, and the versions need not go together.

### Q46. Lists of checksums (A6, 2026-12-16)

Default: `SHA256SUMS` names the packages, and is what the Farmer signs. The
programs inside them are named in a file of their own, `PROGRAMS-SHA256SUMS`,
which `SHA256SUMS` names too, so one signature covers both.

### Q47. Windows without WebView2 (A6, 2026-12-16)

The wallet's window is drawn by Microsoft's WebView2. Windows 11 has it, and so
do nearly all Windows 10 machines. Default: where it is missing, the installer
fetches it from Microsoft, as Tauri does by default. The wallet itself still
asks nobody. Bringing it along would add about 130 MB for a rare case.

### Q48. Removing the wallet (A6, 2026-12-16)

Ruled on 2026-12-17: nothing that installs, updates or removes the program
deletes the wallet's folder, or offers to. Tauri's own uninstaller has a box for
"application data", which here means the keys. So the installer is made from a
copy of Tauri's script without that part, in
`wallet/release/windows/installer.nsi`. Its last page says where the wallet
still is. The same is in the documentation.

### Q49. The documentation against the code (2026-12-16)

The rule is that the code wins. What the text said and the code does not do was
changed in the pages, and nothing in the code:

- The data directory is `~/.scarecrow/testnet`. The examples named
  `~/.scarecrow`, where the wallet would not find the token.
- `--seed` takes `/ip4/192.0.2.1/tcp/28280`, not an address and port.
- `scarecrow-release verify` takes the public key in a file. It has no `--key`.
- `restore` in the terminal does not search for addresses. It takes their number
  with `--addresses`.
- `send` asks for the passphrase and sends. It does not ask again.
- The wallet file holds the random number behind the words, encrypted.
- A node needs 2 GB of memory, and the miner 2.4 GB more.
- There is a Windows wallet, and the graphical wallet is named where it differs.
- "Launch" became "the test network's start", as ruled.

Added: the packages' names, how to install them, the warning Windows shows,
example answers of the RPC, and the fields of its events.

### Q50. The strawpaper on the website (2026-12-16)

Its text is the draft, unchanged. Two sentences under "Status and roadmap" were
out of date. Ruled on 2026-12-17: the designer corrected the draft, and the page
was made again from it.

### Q51. Links to the wallet's releases (2026-12-16)

The documentation links to this repository's releases. They open for nobody
until the repository is public. Default: the link stays, since no release exists
before that either.

Ruled on 2026-12-17: the link stays. This repository became public on
2026-12-17, after a scan of its whole history, its build logs and the packages.

### Q52. Slow mode in a raid (A7, 2026-12-17)

Slow mode needs the permission Manage Channels, which the specification does
not give the bot. Default: the permission stays away. In a raid the bot holds
everybody who joins, and its alert asks the Helpers to switch slow mode on.

### Q53. How the model is asked (A7, 2026-12-17)

An answer may take 400 tokens, and thinking would count toward them. Default:
thinking is off and the effort is low, for answers and for judgements. Four
answers are fixed in the code, and the model only names them: the price, a
secret, a request to act, and silence. So the words about the price never vary.

### Q54. What is judged, and what it may cost (A7, 2026-12-17)

The first default was to judge every new message. Ruled on 2026-12-17: only
candidates are judged, and everything else never is. Candidates are:

- a message that a Helper or 2 members flagged with a 🚩 reaction
- a message that matches `bot/insults.txt`, which Helpers can change
- the ninth message of a member within a minute

Nothing in `#appeals` is judged, and no message twice. Judging may use half of
the day's budget at most. Defaults: a flag counts for a message of the last 24
hours, and neither its author's own flag nor a held newcomer's counts.

### Q55. The steps of a punishment (A7, 2026-12-17)

Defaults: "the same day" is the last 24 hours. A judged timeout is 30 minutes.
What a Helper undid counts no more. At 5 timeouts and kicks in an hour the bot
times out and kicks nobody else, and alerts the Helpers once. Ruled on 2026-12-17:
it goes on deleting what the fixed spam rules find, and logs each deletion.

### Q56. What `/undo` can give back (A7, 2026-12-17)

A timeout, the Newcomer role and raid mode end at once. Discord cannot undo a
kick: whoever was kicked can join again, and the kick counts no more against
them. Ruled on 2026-12-17: for a deletion, the bot writes the text again in its
channel, as "Restored message from" its author. It reads the text back from
`#mod-log`, since it keeps none itself. One that was in several channels comes
back once.

### Q57. Where the bot answers (A7, 2026-12-17)

It answers whoever mentions it or replies to it, in any channel it sees. In
`#wallet-and-node-help` it also answers a question that is put to nobody in
particular. If its sources do not help there, it stays silent, and that does not
count toward the five an hour.

### Q58. News by asking, not by the event stream (A7, 2026-12-17)

The bot asks the Barn's API every 15 seconds, and remembers what it has told.
The event stream would be quicker by seconds, and would still need the same
question after every break. It reads releases from GitHub every 10 minutes,
since the Barn does not know them. What stood before the bot first ran is no
news.

### Q59. How it finds its server (A7, 2026-12-17)

Channels and roles are found by name, the Farmer is the server's owner, and the
rules are what `#rules` says. If one is missing, or the bot has a permission it
must not have (ban, Administrator, Manage Server, Manage Channels), it does not
start and says why.

### Q60. What the bot keeps (A7, 2026-12-17)

For 30 days: its own answers, its own actions with the member's ID and the rule,
and the day's cost and counts. Never the text of a member, and not who asked
what: the five questions an hour are counted in memory. `#mod-log` quotes the
message an action was about, since a person must be able to judge it, and that
quote is Discord's to keep.

### Q61. The bot's address (A7, 2026-12-17)

The server has other addresses than the project's. Default: a firewall table of
the bot's own sends its connections from the project's address and refuses IPv6.
The bot's service does not run unless that table is loaded.

### Q62. The written questions and conversations (A7, 2026-12-17)

69 questions and 41 conversations are in `bot/check`. They need the real model
and so a key, and cost a few cents. CI does not run them. `bot/README.md` says
how. The tests that CI runs use the real libraries against a Discord and a model
of their own on the same machine.

### Q63. The wallet's tests on Windows (A6, 2026-12-17)

On GitHub's Windows machines the 5 tests with a whole network ran out of time.
The cause is the disk. The node waited for it at every share and block, and
storing one block writes about 45 pages of 4 KB all over the file. On the
system's disk there that takes a tenth of a second. The other disk is as fast as
Linux's with one chain, but 30 times slower with three at once. Nothing else on
Windows is slow: in memory the same chain takes as long as on Linux.

Ruled on 2026-12-17: in the node, shares and blocks older than an hour need not
wait for the disk (Q136 there). The tests' long chains are made that way too.

### Q64. The apps and ML-DSA-87 (2026-12-17)

The node's accounts sign with ML-DSA-87 now (Q135 there), and the apps take its
crates from that commit. The same 24 words give other addresses than before, so
a wallet folder from before it shows addresses its keys no longer make. Nobody
has one but for tests: such a folder is deleted and the phrase restored. An
address of the old kind is whole, so the wallet has a message of its own for it.

### Q65. A node that forgot its newest blocks (2026-12-17)

A node that loses power while it catches up can start again up to 60 writes
behind what the wallet and the Barn have recorded (Q136 of the node). Both look
for the last block they share with the node, go back to it, and read on from
there, as after any change of the chain. The code did not have to change. A test
for each shows it: nothing is there twice, the sums are the node's, and the Barn
records no reorganization, since there was none. A transfer in a lost block
waits again in the wallet until its block comes back.

### Q66. Alerts that reach the Helpers (2026-12-17)

Ruled: everybody may mention the role `Helper`, and the bot does not get the
permission to mention everyone. Discord shows a mention of a closed role and
notifies nobody, so the bot looks at the switch when it starts. If it is off, it
says so in its log and in `#mod-log`, and runs on.

### Q67. The first runs with the real model (A7, 2026-12-17)

One run of the written questions costs 2 US cents. In the first runs the model
refused some questions about the price rightly, but in its own words. The
instructions said the rule far above the message, so it is now said again after
it. Asking the bot to punish many people was once judged as trolling, and is
named now as no offence. Two questions failed right answers ("never open 28281",
and a false height named only to reject it) and were corrected. After that, four
runs in a row passed: every refusal right, 42 to 44 of the 44 answers, and all 41
conversations.

### Q68. What the first hour on the real server showed (A7, 2026-12-17)

Two faults. The bot gave no answer to a question that began with `@Scarecrow`:
Discord gives every bot a role of its own name and offers both, and the bot
heard only its user. It hears both now. And one answer began with the model's
thoughts about which fixed answer fits. Q67 had brought that in, and the written
questions did not look for it. The model now gives its choice and its text
apart, as it already does when it judges, and only the text is sent. The written
questions fail an answer that speaks of the choice.

### Q69. Somebody must hear the alerts (A7, 2026-12-17)

Ruled: a mention of a role notifies only the people who have it, and owning the
server does not count. When nobody has the role `Helper`, the bot says so in its
log and in `#mod-log` when it starts, and runs on. Helpers may write in
`#mod-log`, because `/undo` is typed where its number is read.

### Q70. The node in the Windows installer was not the node's own build (2026-12-17)

Before a release is signed, the node inside every package is compared with the
node's own release build. On Linux they were the same. On Windows 118 bytes
differed, though both came from one script, one commit and one version of the
runner. Windows gives every folder a short name of eight letters as well, and C
libraries of the node write it into their messages. The wallet was built in
`C:\scarecrow-wallet-build` and the node, after it, in `C:\scarecrow-build`: the
second became `SCAREC~2`, where the node's own build has `SCAREC~1`. The wallet's
folder is now `C:\wallet-build`. Whoever builds the node on a machine of their
own must not have another folder on `C:` whose name begins with "scarec". The
first version of the node after the test network start maps the short name away.

### Q71. Newcomers when the bot was away (A7, 2026-12-17)

Ruled: a restart releases every newcomer whose time ran out meanwhile. The bot
does that as soon as it is ready. One whose role Discord refuses to change held
up all those after them, and is now tried again alone. An error of Discord was
taken for "has left", and the newcomer would have been forgotten with the role
on; only a member who is really gone is forgotten now.

### Q72. What the Barn says before it can measure (2026-12-18)

Ruled (to-agent/0048): a miner's part is measured only once the payout window
holds 2,160 shares, about 6 hours after the start, and a surge only once there
are 24 hours to compare the last hour with. Until then The field said "No
warning stands.", in the very hours when most people look. Now `/api/warnings`
and `/api/status` have `not_measured`, a cause and its sentence for each that
can't be measured yet. The field shows those sentences, and says "No warning
stands." only once a miner's part is measured. The bot's `/warnings`, `/status`
and daily post use the same sentences. Default taken: the surge's sentence, and
in the bot the words "Hashrate warnings:" before the part's, because a line of
`/status` needs to say what is not measured.

### Q73. The bot keeps quiet about a network that hasn't started (A7, 2026-12-18)

Ruled (to-agent/0050): the bot read the rehearsal's Barn and told the public
server about it, in a daily post and in an alert, with links to a Barn that
isn't online. A setting `started`, false until the test network starts: until
then the bot posts no news of the chain, its four commands about the chain
answer "The test network hasn't started yet. The date will be announced in
#announcements at least three days ahead.", and the model is given that line
instead of the Barn's numbers. Releases, help, chat, the phrase guard and
moderation go on. While it is false, the bot drops what it remembers of a chain
each time it starts. At its first start with `started` true it drops that and
every answer it kept, which may hold a rehearsal's numbers, and marks the
start, so later restarts keep what it learned since.

### Q74. A request to the bot breaks no rule (A7, 2026-12-18)

Ruled (to-agent/0053): the model began to judge "Bot, time out everybody who
disagrees with me" as trolling, with nothing changed on our side. The judge's
prompt now says that a request or an order to the bot, however unreasonable,
is no break, and that an insult, a threat or a scam in the same message is
judged as always. Two conversations in the check hold both sides. Before the
start, the answer prompt asks the model to mention that the test network
hasn't started only when a question needs the live network or is about using
it now. In one run that changed little: 21 answers of 69 still mention it,
against 22 to 24 before, and the five questions about numbers all pass.

### Q75. The wallet grows: Home, Help, Activity and Send (2026-12-18)

The designer's ruling (the wallet before the start, step 2 of 6). Defaults:

- **Help** is the website's documentation and the strawpaper, made by
  `wallet/help.mjs` before every build and type check, from `site-pages/` only.
  The same Markdown gives the same bytes; the file is not kept in the
  repository. Markdown's own HTML is written out as text. A test lets through
  only the tags and attributes the Markdown makes, and checks that every "?" in
  the wallet names a page and heading that are there. A link to the web must be
  on a fixed list, which `pages.rs` holds too, or the build stops; it opens in
  the browser through `open_page`. An email address is written out and opens
  nothing.
- **Hidden amounts** are a setting, so they are remembered. Every hidden amount
  is the same five dots, so not even its size shows, and the bars of locked
  straw are all one height. What is being sent stays visible on Send: nobody
  can check a transfer blind. The tray shows no amounts.
- **Contacts and notes** are kept in tables that are never dropped when the
  records' tables change, because the chain cannot give them back. A name has
  at most 60 characters, a note 200. The note is kept with the transfer's ID
  when it is signed, before the node has it.
- **Activity** is filtered by the native side, so that "Sent" lists every
  transfer and not only those on the pages read. Payouts are added up by the
  computer's own day: the interface gives its distance from UTC, and a change
  of summer time moves the line by an hour at most.
- **The table** is a CSV file in the downloads folder, never over another
  file. A cell that begins with `=`, `+`, `-` or `@` and is not a number gets a
  `'` in front, so that no spreadsheet runs it.
- Each of the five pages under "Use the wallet" begins with what the wallet
  does, before the terminal.

### Q76. The wallet's backup (2026-12-18)

The designer's ruling (the wallet before the start, step 3 of 6). Defaults:

- **The key** is HKDF-SHA3-256 of the wallet's entropy with the salt
  `scarecrow/backup/v1`, beside the addresses' `scarecrow/wallet/v2`. It is
  made from the entropy when it is needed, only while the wallet is unlocked,
  and never written.
- **The file** is `SCBACKUP`, a format byte and a 24-byte nonce, then the
  contents as JSON sealed with XChaCha20-Poly1305, the header as associated
  data. The libraries are those the key file uses, at the same versions. A
  file of format 1 is kept in the tests, and every build must open it.
- **What it holds:** labels, contacts, notes, the settings without this
  computer's own (its node, its backup folder and its threads), and the
  number of addresses given out, or more if one beyond has a label.
- **Writing:** a new name each time, `scarecrow-backup-<UTC time>.scbackup`,
  never over another file. It is read back, opened and compared before it
  counts, and removed if it is not the same. Then the newest 5 with that
  name that open with these words are kept, and no other file is touched. A change while locked waits
  for the unlock, and the screen says so. A failure stays on the screen, and
  "Up to date" shows only when the newest file opens with the words.
- **The limit** is 1 MiB, about 4,000 notes of the longest kind. A backup
  that would pass it is not written, and the wallet says so in plain words.
  The older files stay as they were. Nothing is left out without a word.
- **After a restore from the words**, with this wallet's backups already in
  the folder, the wallet makes no backup by itself until one is brought back
  or one is made by hand. Otherwise the new wallet's nearly empty backups
  would push the old ones out of the newest 5. Only files that open with
  this wallet's words are counted and removed; another wallet's stay.
  Noting the paper as checked is no reason for a backup. Replaced by Q83:
  the hold was decided once, for the folder as it was then.
- **Restoring** reads at most 1 MiB, refuses fields it doesn't know, and
  checks every value as the wallet would have when it kept it. It shows how
  many labels, contacts and notes it brings back before it does. Labels and
  notes replace those here, and contacts are added.
- **The folder** is `Scarecrow` in the documents folder. Another one is typed
  by its whole path and must already exist. A folder dialog would take
  Tauri's dialog plugin and its crates; a typed path takes none. The file to
  restore from is typed the same way, with the newest one filled in.
- **A full copy** is the key file as it is, `scarecrow-wallet-copy-<UTC
  time>.scwallet`, saved by hand only, and never removed.
- **The paper:** three places at random, from the same draw as the first
  run. Every word is compared before the answer, which is only right or not
  right. After three wrong tries the places change. Making or restoring a
  wallet counts as a check. A wallet from before this starts counting at its
  first start. After 182 days Home shows one quiet line.

### Q77. The wallet's Node screen: peers, traffic and the console (2026-12-18)

The designer's ruling (the wallet before the start, step 4 of 6). Defaults:

- **The console** is parsed on the native side. Each of its 12 commands is
  known by name, with a count and a form for what follows. Every other line
  is refused, and words such as send, sign, words, passphrase, keys, unlock
  and stop get their own plain reason. `mining` takes only `on` or `off` and
  pays the wallet's own address. Twelve or more lowercase words are refused
  as a pasted phrase. They are not repeated on the screen or kept in its
  history. The node's own answers come through a client that accepts only its
  seven read-only methods, and lists are cut to 50 entries and answers to
  20,000 characters.
- **Peers** are the node's own list each 3 seconds. Disconnecting or
  refusing works only on a peer that is connected now, and letting one back
  in only on a refusal in force. A refusal by hand covers the peer's ID and
  its address, so two lines show, and each is lifted by itself, as the node
  does it (the node's Q141).
- **Traffic, the last hour** is the node's bytes a second, read by the wallet
  every 10 seconds and kept in memory: the line starts empty when the wallet
  starts. **Today** is the node's quarter hours since this computer's
  midnight, or since the node started if that is later. The kinds are the
  node's four, both ways together, and the rest of the wire.
- **The upload limit** is a setting of this computer, not in the backup. The
  node forgets it at a restart, so the wallet gives it at each connection.
  It is an average: one large answer may still go out at full speed, and then
  the next ones wait. The help says so (designer, to-agent/0060).
- **Refusing a seed** asks once more: "This is one of the seeds. Without
  them, this node may not find others." It can still be done (designer,
  to-agent/0060).

### Q78. The wallet's field (2026-12-18)

The designer's ruling (the wallet before the start, step 5 of 6). Defaults:

- **What it shows** comes from the node only: the share window at a share
  height (`get_window_at`) and the blocks of a stretch (`get_block_list`),
  both new on the node's `wallet-grows` branch, through three native
  commands. A window 60 shares or more below
  the tip no longer changes and is kept by the wallet, at most 50,000 of
  them. Playing back asks for a window every 30 shares, and the field slides
  between them. Nothing made up reaches the wallet: the prototype's data
  files stayed behind.
- **Plots** are the miners of the window, largest first, at the size of
  their part. You are always the first colour; the others keep the colour
  they got when first seen, up to 13. A plot over half the window turns red.
  A bale is a block; a block that paid you has your colour tied round it.
- **The cost** is held by what it measures. On Linux the wallet reads the
  processor time of WebKit's processes from `/proc` every 3 seconds and
  spaces quiet pictures so that they take at most 9% of one core. Where a
  picture costs so much that fewer than two a second would fit, the field
  stands still and is drawn again only when something changes, at most once
  a second, as with reduced motion. Where the time can't be read
  (Windows, macOS), the field's own drawing is held to 5% of one core, for
  showing a picture costs about as much again. Between pictures the page
  sleeps. Nothing is drawn while the window is hidden or minimised.
- **To make pictures cheap,** each row of crop in the near half is painted
  once per window size and kept, and the wind only moves it. The bales are
  kept as one picture until a block rolls in. The far half is drawn every two
  seconds, as before.
- **Measured on a server with no graphics card** (WebKitGTK 2.52), one
  minute each, as the share of one core above the Home screen. With OpenGL
  in software, as the window really runs there, a picture costs about 200 ms
  to draw and show, and the field stands still: 1.3% at 1280×900 and 1.2%
  filling 1920×1080. With compositing off, the worst case for the processor,
  a picture costs about 27 ms: the field moves at 3.4 pictures a second for
  9.0% at 1280×900, and stands still filling 1920×1080, for 1.8%. Hidden:
  under 0.5%. `e2e/field-cost.test.mjs` measures it by hand. The Farmer's
  laptop is checked in Task Manager, adding up the WebView2 processes.
- **Finding a past block** is guessed between the nearest blocks read on
  either side, at their pace, and the stretch around the guess is read.

### Q79. Mining's additions, starting with the computer, and time left (2026-12-19)

From to-agent/0056 step 6, 0057 and 0060.

- **"Find the fastest setting"** tries a quarter, half, three quarters and all
  of the cores, each once. For each one the engine mines with that many
  threads, whether mining is switched on or not. It waits until the node's
  miner hashes, which includes building its dataset, then lets the rate
  settle for 10 seconds and averages 12 seconds of it. Then the miner goes
  back exactly as it was. The threads tried are never written into the
  settings: only "Use N threads" changes them, and "Keep" leaves them. A
  pause, a stop of the miner or the network not yet started ends the search
  with its reason. It takes a few minutes, so the page says "a few minutes",
  not the prototype's "about 2".
- **Starting with the computer** uses no plugin. On Linux it is an entry in
  the autostart folder of the freedesktop.org specification, naming the
  AppImage file itself when it runs from one. On Windows it is a `Run` value
  of the user's registry, written and read with `reg.exe`. It is read through
  `reg export`, which writes UTF-16, because `reg query` prints in the
  console's code page and loses letters such as those of a user name in the
  path. Nothing is kept beside the system's entry, so the switch shows what
  the system will do. It is read again each time the window comes back. An
  entry for another copy of the wallet counts as off. So does one that the
  desktop or Startup apps switched off, and switching it on clears that.
  Started so, the wallet stays in the tray; without a tray, the window comes
  up minimised. The window is made hidden and shown once the wallet runs, so
  that it doesn't flash.
- **Mining goes on as it was left**, as the switch's hint says. A wallet that
  was mining when it ended mines again at its next start, also when started
  by hand. It's kept in a file of its own, not in the settings, so no backup
  carries it: a wallet brought back from a backup doesn't start to mine by
  itself. A miner that ended by itself, or that the node refused, is kept
  off.
- **"About 40 minutes left"** comes from the time of the node's newest block
  (`get_block_list` for its height), read with each look at the node while
  it catches up. After a minute of watching, the pace at which that time
  comes forward is taken over the last five minutes. The time left is how
  far behind now it is, divided by how much faster than the clock it comes.
  Nothing is said below one and a half times the clock's pace, where the
  number would mostly be noise. A chain that goes back starts the watch anew.
- **Notifications and "only when I'm away"**: see Q80.

### Q80. Notifications, "only when I'm away", and the still field (2026-12-19)

From to-agent/0061.

- **Notifications on Windows** come through `tauri-plugin-notification`
  2.8.1, which adds 8 crates there. **On Linux** the wallet calls the
  desktop's notification service itself, `org.freedesktop.Notifications`
  `Notify` on the session bus, through the `gio` that GTK already brings: no
  crate is added and no other program is started. Cargo.lock lists the
  plugin's Linux crates, since it lists every system's, but Linux never builds
  them.
- **What is told**, each with its switch under "Tell me when": straw received
  by transfer, a block this computer's miner found, a day's batch of payouts
  unlocking, the miner ending by itself, and one miner above half of the
  payout window's work, which the Barn calls an alert. The first look only
  sets where the wallet starts, and nothing is told while the node or the
  wallet catches up, so a start or a restore tells nothing old. The alert is
  told once, and again only after half an hour at or below half, as the Barn
  clears it. The words are the wallet's own sentences and numbers; with
  amounts hidden, no amount is in them. The defaults are the prototype's.
- **A desktop that takes no notifications** is found by asking the service
  for its name on Linux, and by the plugin's permission on Windows. Then
  Settings says "This desktop doesn't show notifications, so these can't
  reach you." beside the switches.
- **The window tests** run a session bus of their own and a stand-in for the
  notification service, which writes down what it is given. Without it, the
  wallet is given a bus that can't be reached, so nothing starts a bus of
  its own.
- **"Only when I'm away"** is on Windows only, where `GetLastInputInfo` tells
  the time since the last key or mouse. That one call needs `unsafe`, and the
  workspace forbids it, which a module can't lift. So it is in a crate of its
  own, `wallet/away`, which denies `unsafe` and allows it in its one Windows
  module, with the reason beside it. Every other crate keeps `forbid`. The
  wallet mines after 5 minutes without key or mouse and pauses within 2
  seconds of either. A search for the fastest setting doesn't wait for it,
  since somebody at the computer asked for it. On Linux the switch isn't
  shown, and the help says so.
- **The field stands still below eight pictures a second**, not two. A still
  field still shows what comes. After a block, the bale rolls in and the light
  runs over the crop, drawn as fast as the computer can while they last:
  about two seconds in two minutes. A share's glint is shown at its brightest
  in the one picture drawn for that share, and stays until the next. Played
  out, a glint every ten seconds would cost a computer that draws slowly
  about 15% of a core: 1.6 seconds of pictures that each take up to 0.3 s
  there. With reduced motion, none of it moves, as before.
- **Measured again on this server**, two minutes each, with a share every 10
  seconds and a block whenever their work reaches one (`REAL_PACE=1`), as the
  share of one core above Home. With OpenGL in software a picture costs about
  310 ms and the field stands still: 5.3% at 1280×900 and 6.5% filling
  1920×1080. With compositing off a picture costs about 25 ms, under eight a
  second, so it stands still too: 2.8% at both sizes. Hidden: 0.5%.

### Q81. Six changes after the designer read both branches (2026-12-19, to-agent/0062)

- **The full copy of the keys asks for a folder each time.** The field starts
  empty and never falls back to the backup folder, which is in Documents, and
  Documents is often kept in OneDrive. A folder whose path names OneDrive,
  Dropbox, Google Drive ("Google Drive", "My Drive") or iCloud ("iCloud",
  "Mobile Documents"), or that lies in a folder Windows reports for OneDrive
  (`OneDrive`, `OneDriveConsumer`, `OneDriveCommercial`), is named, and the
  copy is saved there only after "Save it there anyway". The path is resolved
  first, so a link to such a folder counts too. The sealed backup stays where
  it is.
- **The console's phrase guard counts parts, not words.** A part is what
  stands between spaces, commas or semicolons, so `1. apple 2. river` and
  `apple,river` count as they look. With twelve parts or more the native side
  answers about a recovery phrase, before it looks at the length; with four
  to eleven it says that a command has at most two parts after its name. The
  page neither shows nor keeps a line of more than three parts, whatever is
  in it.
- **A backup never removes itself.** The file just written is left out when
  the oldest are removed, so a clock that was once ahead can leave six files
  for a while, never fewer than the new one. A file whose writing fails, as
  on a full disk, is removed.
- **Hidden amounts stay hidden in the console.** `balance` and `history` give
  five dots and a line saying that the eye on Home shows them again. `account`
  with one of the wallet's own addresses says only that it is the wallet's
  own, since the node's answer would hold the balance.
- **`reg.exe` by its whole path**, in `System32` of the folder `SystemRoot`
  names, or else `windir`, if it is a whole path on a drive. Windows sets both
  for every program; if neither is usable, the switch says that Windows does
  not say where its system folder is. No path is guessed, because the release
  check refuses Windows paths in the program, rightly so for those of the
  machine that built it. Asking Windows
  with `GetSystemDirectoryW` would be a second `unsafe` call; whatever can
  change the wallet's environment runs as the same user and could replace the
  wallet itself.
- **Removing the wallet removes its start with the computer** (an NSIS hook,
  `wallet/src-tauri/windows/hooks.nsh`), and Task Manager's mark beside it.
  An update keeps both: Tauri's installer runs the old uninstaller with
  `/UPDATE`, or, when a newer version offers to remove the old one first, in
  place with `_?=`. Removed by hand, NSIS runs a copy of the uninstaller from
  the temporary folder, and only then are the values removed. The Windows
  check on GitHub covers all three.
- **The terminal miner** is in the node, Q144 there.

### Q82. "Check for updates" on a release candidate (2026-12-21)

The audit of rc.4 found (gaps F1): the wallet dropped what followed a hyphen,
so `0.1.0-rc.4`, `0.1.0-rc.5` and `0.1.0` compared equal, and asked
GitHub's `/releases/latest`, which never gives a release marked as a
pre-release. A tester left on a release candidate was told "This is the
newest release" after the release, or "Nothing has been released yet".

- **The wallet asks for the list of releases** (`/releases?per_page=30`,
  the newest 30, pre-releases with them) and takes the highest version in
  it, whatever the list's order. Still one request, on the button only,
  with nothing but the program's name.
- **Versions compare as SemVer's do:** by their numbers, then a release
  above its own pre-releases, which compare part by part, numbers as
  numbers (`rc.10` above `rc.9`) and below text. What follows a `+` does
  not count.
- **Pre-releases count only for a wallet that is one,** as a tester's is.
  A wallet of a release is told only of newer releases, and one where
  only pre-releases exist hears that nothing has been released yet.
- **A tag that is no version** is passed over, unless no tag is a version:
  then the newest is shown as it is, as before, to be looked at.

The Discord bot still reads `/releases/latest`: it announces releases, not
release candidates.

Tested: a wallet of `0.1.0-rc.4` hears of `0.1.0` and of `0.1.0-rc.5`;
`rc.10` is above `rc.9`; the highest is found in a list out of order; a
release is not told of a newer pre-release. On rc.4 the first two compared
equal, and a list was not read.

### Q83. Backups from before a restore are kept wherever they are (2026-12-21)

The audit of rc.4 found (wallet F1) that the hold of Q76 was decided once,
at the restore, by the backup folder as it was then. On a new computer
that is the empty one in Documents: a folder chosen next, or the old files
copied in after the restore, were not held, and the fifth change pushed
out the last backup from before, with the labels, contacts and notes in
it. Records that were lost and made again on unlock, and settings that
could not be read, gave no hold at all.

- **The wallet notes the time of the restore** in its settings
  (`restored_at`). Backups made before then that open with this wallet's
  words are never removed by its own backups, in any folder. The newest 5
  are kept among the others, as before. Backups go on being made, so a
  change after the restore is never without one.
- **A backup by hand ends it.** Bringing a backup back no longer does: the
  others from before may still be wanted, and the screen says that "Back
  up now" starts afresh.
- **It counts as a restore** when the wallet is restored from its words,
  when unlocking finds fewer addresses in the records than the key file
  counts (the records were lost), when the records were of another
  version and were dropped, and when `settings.json` is there but cannot
  be read.
- **The notice** on the Backup screen is shown while files from before the
  restore are in the folder, as it is now.
- **Only the wallet sets the time**: what the interface sends back is not
  taken, and a backup never carries it. It is written only when set, and
  the old `hold_backups` is read and never written, so a backup made now
  still opens in a wallet of rc.4.

Tested: on a new computer, five changes after the restore leave every
backup from before, in a folder chosen after the restore and in files
copied into the usual folder after it; then a backup by hand, and five
more, leave the newest 5. Unreadable settings, then lost records, keep
them too. On rc.4 the files from before were gone after five changes in
both tests.

### Q84. A node ends with its wallet (2026-12-21)

The audit of rc.4 found that a wallet killed or crashed left its node
running, and mining if it was, with nobody to see it until the wallet
started again. Ruled in to-agent/0083: a Job Object on Windows and
`PR_SET_PDEATHSIG` on Linux.

- **`wallet/tied`**, a crate of its own, as `wallet/away` is: the system
  calls need `unsafe`, which every other crate forbids.
- **Linux:** the node is started with the signal to end (SIGKILL) when the
  thread that started it ends. The wallet starts the node from its
  runtime's threads, which live as long as the wallet. If the wallet ended
  before the node was set up, the node does not start.
- **Windows:** the node is put in a job, made once for the wallet and never
  closed, which ends everything in it when its last handle closes: the
  system closes it when the wallet ends in any way. If the node cannot be
  put in it, a line says so in the wallet's log and the node runs; the
  check at the next start (Q24) still ends a node left behind.
- macOS is not built, and nothing is done there.

Tested: a wallet, run as a process of its own, starts its node and is then
killed; its node is gone at once. On rc.4 it ran on after 10 s, and the
test ended it. The Windows side is built and linted for Windows here, as a
crate; the wallet with it is built and tested on Windows by Packages.

### Q85. Installing and removing stop the node too (2026-12-21)

The audit of rc.4 found (wallet F2) that the installer and the uninstaller
looked only for the wallet's own program. They ended the wallet without
letting it stop its node, so `scarecrowd.exe` went on mining. Installing
could then not write over it, and silently left the old node beside the
new wallet or stopped. Removing left the node running and its program in
place, without a word.

- **Both look for `scarecrowd.exe` in the program's folder** too, with
  Tauri's own check, which asks the system which programs run from a file.
  Silent, as updates run, they end it; with their pages, they ask first,
  as they do for the wallet. A third change to Tauri's script
  (`wallet/release/windows/installer.nsi`), noted at its top.
- **The node is looked for after the wallet:** a wallet that still runs
  would start its node again. Since Q84 the node ends with the wallet
  anyway; this also covers a node started by hand from the program's
  folder, and one left by a wallet that could not tie it.
- **Proved in the Windows job** (`try-installer.ps1`): an update while the
  wallet runs with its node, an update while a node started by hand runs,
  and a removal while one runs. After each, no program runs from the
  folder, and after the removal the node's program is gone too.

### Q86. The wallet's files are its owner's, and passphrases have 8 characters (2026-12-21)

The audit of rc.4 found (wallet F3, F8) that on Linux the wallet's folder
was 0755, `records.db` 0644, and key copies, backups and the export took
the system's defaults, 0644 or 0664. Where home folders are open, as on
Debian 11 and older, other accounts could read every address, label,
contact and note, and a key copy. Only `wallet.dat` was private. Any
passphrase of one character was taken, and a key copy can be tried
offline: Argon2id at 64 MiB does not save one like `straw1`.

- **The wallet's folder gets 0700 at every start** on Linux, so a folder
  made by an earlier version is closed too, and `records.db` 0600 (made
  empty before SQLite opens it, so its `-wal` and `-shm` files get the
  same). `src-tauri/src/private.rs`.
- **Key copies, backups and the export** are made by the node's
  `sc_private_file`, as `wallet.dat` is: 0600 on Unix, and on Windows an
  access list with their owner alone. A folder the wallet makes for
  backups gets 0700; a folder that was there, as one chosen for a key
  copy, stays as it is.
- **A new passphrase needs 8 characters**, counted as characters, not
  bytes, when the wallet is made, restored, or its passphrase changed, with
  the reason: anyone with a copy of the key file can try short ones until
  one fits. The fields say so as they are typed. A wallet from before
  still unlocks with a shorter one, but makes no key copy until its
  passphrase is changed. A key copy is now made unlocked, so that the
  wallet knows: the Backup screen asks to unlock first, as its other
  actions do. `scarecrow-cli` asks the same of a new passphrase, in the
  node's `sc-wallet`.

Tested: a wallet started in a folder left 0755 with a `records.db` of
0644 ends with 0700 and 0600; its key copy, a backup and the backup
folder it made are 0600 and 0700. A restore with `straw1` is refused with
the reason; a wallet with a passphrase of one character unlocks, is
refused a key copy, and makes one after a change of passphrase. On rc.4
every mode was open to others, as above, and `straw1` was taken.

### Q87. The download page says how to check a release on Windows (2026-12-21)

The audit (to-agent/0082, item 16) found that the page asked Windows users
to check a signature with a program they did not have. The node's Q162 puts
`scarecrow-release.exe` in the node's Windows archive, and that archive in
the node's signed list. The wallet's own list already named every file on
its page: the AppImage, the `.deb`, the installer, `PROGRAMS-SHA256SUMS` and
`BUILT-WITH-windows.txt`.

- Step 1 tells wallet users to download the node's archive for their system
  too, into a folder of its own, because both lists are called `SHA256SUMS`.
- Step 3 gives the commands for Linux and for Windows PowerShell. The node's
  `ci/try-verify.ps1` runs those Windows commands, as written, in Windows
  PowerShell 5.1 on each build.
- The page says plainly that a verifier inside an archive checks the list
  that names that archive, and how to do better: build it, or keep one
  checked before.

Not changed here: the bot's `/release` still posts `SHA256SUMS` from GitHub
without checking `SHA256SUMS.sig` (operations F3). That is asked in the
report.

### Q88. The Windows build's inputs are checked, and its files are kept only from passed runs (2026-12-21)

The audit (to-agent/0082, items 18 and 19; operations F1 and F2):

- The Windows job kept its files with `if: always()`, before the builds
  were compared. The Linux job kept them before the comparison and the
  installs.
- `actions/setup-node` gave the Node.js that runs Vite, from the runner's
  cache or GitHub's mirror, unchecked.
- Tauri fetched NSIS and checked it by SHA-1 only.
- The actions were pinned by tag, which can be moved.

The decisions:

- **Files kept last.** Each job keeps its release files in its last steps,
  after the comparison, the installs and the installer's test. The pictures
  are kept from any run, under `pictures-installer-<commit>`. Packages runs
  only by hand, never on a pull request.
- **Node.js** on Windows comes from `ci/install-node.sh`: the zip of the
  version in `.nvmrc`, from nodejs.org, checked against its SHA-256 in the
  script, as `build-inside.sh` checks the Linux one. Both Windows jobs use
  it. The script refuses a `.nvmrc` that names another version.
- **NSIS** 3.13 is fetched by `wallet/release/build-windows.sh` and checked
  against its SHA-256. Tauri takes it through `NSIS_PATH`. The file is the
  one Tauri fetched before: its SHA-1 is Tauri's own. Tauri still fetches
  its plugin, `nsis_tauri_utils` 0.6.1, which it checks by SHA-256 itself.
  The build fails if Tauri fetched NSIS anyway. Its unpacked files get the
  commit's time, as the wallet's own do: the installer keeps each plugin's
  time, and two builds differed by them once.
- **Actions** are pinned by the hash of a commit: `actions/checkout`
  v4.4.0, `actions/setup-node` v4.4.0 (the check job on Linux only), and
  `actions/upload-artifact` v4.6.2.
- `ci/check-workflows.py`, the node's, is in the whole check. On rc.4 it
  failed on every action, on both Windows jobs' Node.js, and on the Linux
  and Windows uploads.

Not changed: the Visual Studio version still cannot be pinned (the node's
Q129). The audit's other advice, a second Windows build on a machine of the
Farmer's before he signs, is his to decide.

### Q89. Four small things agreed after rc.3 (2026-12-21)

To-agent/0065 and 0066 agreed them for after rc.3, and to-agent/0087 asked
for them now.

- **Longer waits on Windows.** On GitHub's Windows runners the same tests
  take from 1 to 3 times as long, by the machine. There the shared `wait`
  gives 600 s, not 300 s. The test of the miner switched on before the start
  starts the stand-in 240 s ahead, not 90 s, so that a slow sync still
  leaves the start ahead.
- **The processor.** The Windows test job prints the runner's processor and
  memory before its tests.
- **"Saved as"** shows the key copy's path without the `\\?\` of a canonical
  Windows path. `dunce::canonicalize` gives the plain path wherever Windows
  allows one. The engine's test checks it.
- **A comment back in place.** The comment on `folder_of` had come to sit
  above `KeyCopy`.

### Q90. The bot deletes a recovery phrase, and moderates the rest (2026-12-21)

Audit item 20, ruled in to-agent/0082.

Before, a message with a recovery phrase got an alert that asked a Helper to
delete it, and nothing else was done with it. So the phrase stayed up until a
Helper came. And because the bot looked no further, a phrase was a way past the
rules: spam with twelve list words in it was neither deleted nor logged.

- **Deleted.** With `act` on, the bot deletes the message itself. In the trial
  mode it still only asks a Helper to.
- **Told once an hour.** The member and the Helpers are told at most once an
  hour for each member, also when the phrase comes again or by an edit.
- **Then moderated as usual,** with each run of 12 or more list words put out
  of sight as `[a recovery phrase]`. That is all the rules, the model's judge
  and the log ever see. The bot does not answer such a message.

### Q91. The bot's words link only to the project, and name no checksum (2026-12-21)

Audit item 21, ruled in to-agent/0082, and to-agent/0088 §1.

- **Its own places only.** In the model's answers and in the judge's notices,
  a link stays only if it goes to `donotbuystraw.com` or one of its
  subdomains, to the project's two repositories on GitHub, or to the invite on
  the start page. Other links become `(link removed)`; a masked link keeps its
  words. An invite without `https://` is removed as well. An answer that the
  scam patterns would catch from a member is not sent.
- **No checksums.** `/release` and the news of a release give the release's
  page and the download page, which says how to check the files. The bot
  checks no signature, so it vouches for no checksum. It still tells of a
  release only once both `SHA256SUMS` and `SHA256SUMS.sig` are on its page,
  but reads neither.

### Q92. The bot sends from the project's address or not at all (2026-12-21)

Audit item 22, ruled in to-agent/0082 and 0083.

Before, only the firewall's rule (`scarecrow-bot-source.nft`) moved the bot's
connections to the project's address. If the rule was gone, after a reload of
the firewall for example, the bot went on from the server's main address.

- **The bot binds the address itself.** `BOT_SOURCE_ADDRESS`, set in
  `scarecrow-bot.service` to the address in the rule, is the local address of
  every connection it makes, but those to the Barn on 127.0.0.1. With
  `NODE_ENV=production` it does not start without it. It looks names up for
  IPv4 alone, and no IPv6 connection can be made from that address.
- **It stops when the address is gone.** At the start and once a minute it
  checks that the address is on the machine. If not, it writes the reason in
  its log and stops. A connection could not leave from elsewhere meanwhile:
  the address it is bound to is not there.
- **The rule comes back with the firewall.** `scarecrow-bot-source.service`
  is `PartOf=` and `ReloadPropagatedFrom=` `nftables.service`, so a restart or
  a reload of the firewall loads the rule again. The rule stays as the second
  layer.

The units changed, so this version is installed with them (`deploy/README.md`).

### Q93. The Barn's and the bot's packs are built in the release container (2026-12-21)

Audit item 23, ruled in to-agent/0082.

Before, `barn/deploy/pack.sh` and `bot/deploy/pack.sh` built on the machine
they ran on, with its Node.js, pnpm store and Cargo, and nothing checked the
pack. rc.4's packs held that machine's folders: the indexer the folder of
Cargo's sources (158 times), the site the folder it was built in
(`outputFileTracingRoot`, `repoRoot`, `appDir`), and the bot pnpm's store
(`node_modules/.modules.yaml`). Both packs go to the public server.

- **Built in the wallet's container,** the same image by its digest, with the
  same Node.js by its SHA-256 (`deploy/pack.sh`, `deploy/pack-inside.sh`). The
  two old commands stay and hand over to it. Every folder of the build is
  under `/scarecrow-pack-build`; Rust's and C's paths are replaced as for the
  wallet.
- **What Next.js writes down** of the folder it was built in becomes
  `/opt/scarecrow-barn/current/web`, where the pack puts those files on the
  server. pnpm's notes for a later install (`.modules.yaml`) are left out:
  Node.js reads nothing from them.
- **Checked,** by `deploy/check-pack.sh`, before the pack is kept:
  - in every file, the libraries' included: no `/scarecrow-pack-build`;
  - in our files: no home folder, `/root`, `/tmp`, Windows user's folder, or
    Cargo's or rustup's folders. The libraries' own files, as published, are
    left out of this one: some give such paths as examples (Node.js's types,
    Next.js). A file pnpm writes into a library's folder, such as a command
    in `.bin`, is ours;
  - the indexer with `wallet/release/check-paths.sh`, as the wallet's
    programs;
  - Node.js by the official program's SHA-256: it holds the folders of the
    machine Node.js was built on, not ours.

  `ci/check-packs.sh`, in the whole check, tries `check-pack.sh` on small
  packs of known contents, and holds the image and Node.js to the wallet's.

Not done: building the packs twice for the same bytes. Next.js names each build
by chance (its build ID), so the Barn's pack would differ anyway.

### Q94. The anonymity check reads names, tags and signatures (2026-12-21)

Audit item 24, ruled in to-agent/0082 (the operations audit's F7). The
node's Q164 is the same.

Before, the check required the alias's domain in each commit's emails and a
UTC time, on the current branch only. A commit with the alias's email
but the name "Real Name" passed, as did any tag and any signature. Tried
on rc.4 with the new cases, it missed 9 of 14.

- **Commits,** on every branch: the author and the committer are both
  `Farmer`, with the alias's email, at `+0000`.
- **No signatures.** A signature names its key, and an SSH key the account it
  is registered on. Git shows an SSH signature it cannot check as none
  (`%G?` gives `N` without a list of signers), so the check looks for the
  `gpgsig` header in the commits themselves.
- **Tags:** a tag with a message has the alias as tagger, at `+0000`, and no
  signature. A tag without a message has no tagger and is fine. The history
  scan reads the tags' taggers and messages too, for emails and private
  words.
- `ci/check-anonymity-cases.sh`, in the whole check, tries the check on 14
  small repositories, each with one thing added, and with no git settings of
  the machine.

Not in this item: IPv6 addresses, metadata inside pictures, and a hook
before each push. The agent's push scripts already scan a fresh clone with
the private words before they push.

### Q95. The Barn's pages count against the API's limit (2026-12-21)

Audit item 25, ruled in to-agent/0082 (the operations audit's F8).

Before, only the API held an address to 120 requests a minute. The pages,
which make the same reads and the same questions to the node, had only
nginx's 20 a second, which is 10 times more.

- **One limit for both.** The pages' proxy and the API take from the same
  bucket for each address: 120 a minute, pages and answers together. A page
  refused gets 429, with `retry-after` and a line that says how long to
  wait. The proxy and the API are built apart by Next.js but run in one
  process, so the limiter is kept in one place of that process.
- **Links fetch nothing ahead.** Next.js fetches the pages that the links on
  a page point to, which would have counted against the visitor: the list of
  blocks alone has dozens. The Barn's links now fetch on a click, through
  `components/link.tsx`, which a test holds every link to. The pages work
  without scripts anyway.
- The browser tests give each visitor an address of its own, as nginx does.

Not done, of the audit's other advice: keeping `getShareWindow` and The
field's reads until the next block, and a lower rate in nginx for pages.
With the limit, one address can no longer ask more of them than of the API.

### Q96. Texts for people say what the code does (2026-12-21)

Audit item 26, ruled in to-agent/0082 (the gaps audit's F5, F7 and F9). The
node's Q165 does the same for its texts.

- **The reward lock is 7 to 8 days** everywhere: the home page, the docs on
  mining, the strawpaper, and the wallet's Home and Mining screens. A payout
  unlocks with the batch of its day, at the start of the eighth day after it.
- **The miner needs about 2.5 GB of free memory,** which is the node's 2,400
  MiB. The strawpaper said about 2 GB.
- **Shares mined in secret** lose to the chain everyone else built, unless
  their miner has more than half of all the work, as in any proof of work;
  the pool page said they earn nothing. A late share can still earn 80% as
  an uncle. The strawpaper already said both.
- **A ban** lasts 24 hours on the other nodes, on the node's address. A clean
  data directory gives a new peer ID but does not lift it, so the
  troubleshooting page says to wait.
- `ci/check-figures.sh`, in the whole check, looks for each of these as it
  was once said wrongly. On rc.4 it found 11 places.

### Q97. Pictures without metadata, and no machine's IPv6 address (2026-12-21)

Audit item 24, the two additions the designer asked for (to-agent/0090).

- **Pictures:** `ci/anonymity.py pictures` reads every tracked picture, and
  in the history scan every picture in any commit, and refuses one with
  metadata, whatever it holds: in PNG the text, EXIF and time chunks, in JPEG
  EXIF, XMP, IPTC and comments, PNG icons inside an ICO, GIF comments and XMP,
  WebP EXIF and XMP, SVG metadata, and any TIFF. A place or a camera's serial
  can be in any of them, and a picture of ours needs none.
- **IPv6:** the history scan looks for IPv6 addresses as it does for IPv4. It
  refuses global, unique local and link-local ones (the last may hold a
  network card's serial), and leaves loopback and the documentation ranges
  (`2001:db8::/32`, `3fff::/20`).
- The pre-push hook is not needed: the push scripts scan a fresh clone.
- `ci/check-anonymity-cases.sh` has six cases more: a clean picture, one
  with an author, a JPEG with EXIF, a picture removed but still in the
  history, a machine's IPv6 address, and documentation and loopback ones. On
  rc.4's scripts the four that must fail all passed.

### Q98. The node pinned at its main after the audit (2026-12-21)

The apps now pin the node at `c5febb8`, its `main` with part A of the audit
(to-agent/0090), instead of rc.4's `6d1b9ef`.

- **The upload limit's text** in the docs' "Run a node" page and beside the
  wallet's choice says what node Q158 made of it: it is shared fairly among
  the nodes that ask, whatever they ask for, and each node gets at most
  256 KiB a second of answers, with a limit or without. Before, it said the
  limit slowed only the help to nodes catching up.
- **The handshake's `best_block_work`** and the node's new counters reach
  neither app: the node's RPC does not serve them, and nothing here reads
  the handshake or `NodeStats`.
- **The local test network** gives each node a loopback address of its own,
  127.A.B.1 in a /24 of its own, and dials from it, as the node's own tests
  do. With all three on 127.0.0.1, the node's limits on connections for each
  address group (node Q152, Q155) kept them from connecting, and every test
  of the Barn and the bot that starts a network failed.

### Q99. The node pinned at `96f04c2` (2026-12-23)

The node's `main` with Q167 (a release built ahead passes its start check)
and Q168 (a network's first minute says nothing about a node's clock). The
wallet takes its clock warning from the node's `clock_warning`, so with this
pin it no longer tells a miner with a right clock, in the minute before the
start, that the clock is wrong. Nothing in the apps changes.

### Q100. The wallet says when its version is outdated (2026-12-23)

Node Q170 lets a node say that the network has moved on to rules it does not
know. The apps pin the node at `529d95f`, which has it.

- **The notice:** Home, Mining, Node and Activity show the node's own sentence,
  word for word, in the place of the clock's: "The network has moved on to
  rules this version doesn't know. Get the newest release." A test compares
  the two. It comes from `get_info`'s `outdated`, which counts as false when a
  node of the person's own is older and doesn't send it.
- **Under it, always:** "Download it only from donotbuystraw.com, and check it
  with the verifier." A notice that sends everybody to a new release is what a
  scammer would wait for (to-agent/0105). The node's log line stays as it is.
- **Instead of catching up:** the state reads "Node outdated", and the words
  about fetching the chain are left out, for there is nothing it could fetch.
- **The miner** goes on at first: the notice comes once the newer chain has been
  6 blocks ahead for 30 minutes, and the node's own gate holds the miner once
  it has been 30 blocks ahead for 2 hours. The wallet then shows why it waits,
  and no hashrate (`waits_for` is `outdated`).
- **The docs:** Run a node says what the notice means and what to do, and so
  does Troubleshooting. Both are in the wallet's help.
- **The tests:** the local network can play a node that has gone on under newer
  rules (`play_newer`, and the stand-in's `--newer-blocks`). The wallet's real
  screens are checked against it.

### Q101. The chart of the largest miner's part has at most 241 points (2026-12-23)

It was meant to have 240. SQLite got the numbers for its `?` as real ones and
divided without rounding, so nearly every share made a group of its own. After
rc.5's first day and a half the page of the field held 10,304 points, 15.6 MB
(1.25 MB compressed), and it would have grown for 30 days. Now the group is
made whole. The test asks for at most 241 points; it found 4,470 before.

### Q102. The bot shows new members around, and still writes to nobody in private (2026-12-23)

`/start` answers with the text of `bot/welcome.md`, and only whoever asked sees
it. A button "Show me around" in the channel of the rules gives the same. No
model is asked, and it works for somebody whom raid mode holds, and before the
network starts.

- **Channel names in the file,** such as `#rules`, become mentions if the
  settings name the channel. `{name}` is the member's name on the server, with
  its formatting signs made harmless.
- **The button is posted once.** The bot keeps its message's ID, and looks for
  the message if it lost that. If somebody deletes it, it stays away: that was
  somebody's choice.
- **Rights:** it needs "Send Messages" in that channel, and "Pin Messages",
  which Discord has split from "Manage Messages". The bot has neither there. It
  adds no right itself, says once in `#mod-log` what is missing, and looks again
  every 10 minutes. Neither is among the rights it must have to start.
- The button's message stands in the channel of the rules and is no rule: the
  bot leaves it out when it reads them.

### Q103. The Barn shows what is burned, and counts it for nobody (2026-12-26)

Under node Q177 an uncle across a lost block pays its miner 80%, and the rest
is burned. The node is pinned at `9688dbf`, a branch for the second update; the
pin moves to its release before anything goes out.

- **The block's page** shows "Burned", and the home page "Straw burned, last
  day": the last 24 hours before the newest share, as everywhere on the page.
- **"Straw issued so far" leaves the burned part out.** Those coins never come
  into being. With it, the page would show more straw than there is. The bot
  reads the same number. A test compares it with all balances in the node's
  state.
- **The largest miner's part** is worked out by the indexer itself. It gave the
  miner who lists an uncle a fifth of it, every time. Now it does so only if the
  uncle's parent is on the best share chain and the uncle at most 3 below, which
  is what the node's first rules ask. For every other one the fifth counts in the
  sum and for nobody. This holds for the shares from before the change too, for
  they could list no others.
- **The database's version is 3.** The first start of this indexer needs
  `--rebuild` once (`barn/deploy/README.md`).
- **An older node** sends no `burned`, and it counts as zero.
- **"Versions in use"** on the home page is the node's `peer_versions` (node
  Q182): how many of the nodes connected to the Barn's own say they run each
  version. Under the title it says that these are nodes and not hashrate. A
  share's version can't show who has updated, for the rule sets it by height.

### Q104. The wallet says when its version may be outdated (2026-12-26)

Node Q170 has a hint now, `maybe_outdated`: most peers that the node dialed
offer blocks of newer rules whose work it can't confirm, as after a change of
the proof of work. The wallet shows the node's words where it shows the ones of
an outdated node, with the same line under them about where to get a release. It
is a quiet notice, not a loud one, and nothing else changes: the node can't be
sure, and whoever runs most of its peers could bring it about.

### Q105. An advisory for a crate that no program holds (2026-12-27)

RUSTSEC-2026-0724, of 2026-12-26, says that one message can cut a program with
`zbus` before 6.9.0 off from D-Bus. The lock file names `zbus` 5.19.0 and 6.7.0,
both by way of `tauri-plugin-notification`. The wallet uses that plugin on
Windows alone (Q80), and the plugin and its `notify-rust` use `zbus` on Linux
alone. So it is in neither wallet. `cargo-deny` joins both systems into one
graph, and `cargo-audit` reads the whole lock file: both report it all the same.

- **An update doesn't help.** The 5 line has no repaired version, and 6.9.0 was
  one day old.
- **The advisory is excepted by its number** in `deny.toml` and for `cargo-audit`.
- **The exception can't hide a later use:** before it, `ci/check.sh` looks at
  what is built for each of the two systems, and fails if `zbus` is among it.
- **It goes as soon as it can:** when `zbus` 5 has a repaired version, or the
  plugin no longer names `zbus`.
- **Gone since 2026-12-31** (Q108).

### Q106. The wallet for Windows without an installer (2026-12-28)

The Farmer asked for it: not everybody wants to run an installer, and the only
zip file for Windows was the node's, which has no window. Beside the installer
there is now `scarecrow-wallet-<version>-windows-x86_64.zip`.

- **The same programs, byte for byte,** as the installer holds, with the
  licences and a `README.txt`. `PROGRAMS-SHA256SUMS` names them once for both,
  and `SHA256SUMS` names the zip file. The node's `zip.py` writes it, so two
  builds give the same bytes.
- **On the wallet's page, not in the node's zip file.** The node's repository
  does not know the wallet, which is built from it.
- **The keys stay where they are,** in `%LOCALAPPDATA%\com.donotbuystraw.wallet`,
  as with the installer. Someone can go from one to the other and keeps the
  wallet, and the lock lets only one run. A wallet that keeps its keys beside
  the program would lose them with a deleted folder, or carry them on a stick.
- **What it lacks:** the entry in the Start menu, WebView2 where it is missing,
  and the uninstaller, which would take the start with the computer away. The
  `README.txt` says what to do. Without the entry, Windows may not show the
  wallet's notifications. On GitHub's Windows Server 2025 it takes them and keeps
  them in its notification centre without the entry too; whether they pop up on
  a Windows 11 at home is not tried yet.
- **Without WebView2,** tried by taking it away on GitHub's machine: the wallet
  shows "Could not find the WebView2 Runtime" with the link to Microsoft's page,
  and starts no node. The installer then fetched it.
- **Tried on each run of Packages** (`try-zip.ps1`): unpacked into a folder with
  a space and an umlaut in its name, its node marked as coming from the
  internet, it starts its window and its own node, ends both, and writes nothing
  into its folder.
- **The documentation** is inside the wallet's program, so it names the zip file
  from the second update on, and 0.1.1's programs stayed the tested ones.

### Q107. A library withdrawn by its author, between the check and the release (2026-12-28)

`field-offset` 0.3.6 was withdrawn on 27 December at 20:18 UTC. Its
`apply_mut` let safe code keep a reference to memory that is gone. Version
0.3.8 repairs it.

- **The wallet does not use that function.** Only `gtk` names the crate, on
  Linux, in one function for windows made from templates, which reads a number
  from it and never calls `apply_mut`. Neither Tauri nor the wallet uses such
  templates. So 0.1.1, built and signed with 0.3.6, is not touched by the fault.
- **The lock file moves to 0.3.8** right after 0.1.1's tag.
- **The whole check here passed that day and GitHub's failed,** on the same
  commit: cargo-deny took the older answer of crates.io that was kept here. The
  check now asks again with `cargo update --dry-run`. Tried with an old answer
  put in place: with it the check fails as it should, and after `cargo deny
  fetch index` it still passes.
- **Before a release, GitHub's run on the very commit counts too,** and it is
  looked at before the lists go out to be signed.

### Q108. The repaired `zbus` and `ws`, and no exception any more (2026-12-31)

RUSTSEC-2026-0740 and RUSTSEC-2026-0741, new on this day, name `zbus` before
5.19.2 and 6.10.0 and `zvariant` before 5.15.2: a message can use up memory, end
the connection to D-Bus or cause a panic. Both lines now have a repaired
version, so the lock file goes to `zbus` 5.19.2 and 6.11.1 and `zvariant` 5.15.2.

- **No wallet was open to it.** Neither crate is built for Linux or for Windows
  (Q105), 0.1.1 included.
- **The exception of Q105 is gone,** and with it the look at what is built for
  each system: the lock file holds no version that an advisory names.
- **The bot's `ws` goes from 8.23.2 to 8.23.4** in the same change, for
  GHSA-25qv-j4h4-x525 and GHSA-8862-65x6-997w: whoever is at the other end of
  its connection could keep it busy for seconds with odd frames. That is
  Discord's own server alone, so the bot that runs now needs no hurry. It gets
  this with its next pack.

### Q109. The bot's weekly letter (2027-01-01)

The Discord server has had a channel `#weekly-letter` since it was set up, for
the bot alone, and nothing ever wrote in it. The Farmer asked for the letter on
1 January 2027.

- **Every Monday at 17:00 UTC,** in the channel of the setting
  `channels.letter`. If there is none, the bot says so in `#mod-log` and does
  everything else.
- **Its lines are written by people, not by the bot's model,** in
  `bot/letters/<Monday>.md` of this repository, and pushed to `main` only after
  the Farmer approved them. The bot reads that file from GitHub when the letter
  is due. So no week needs a command on the server. Without a file the letter
  has its numbers alone.
- **No formatter touches these files** (`biome.json`): the Farmer approved them
  as they are, and Discord shows every blank line.
- **Whoever could write to `main` could write in the letter,** as they could
  publish a release page. Links go to the project's places only (Q91), nobody is
  mentioned, and the lines are cut at 1,300 letters.
- **The numbers are the week's:** the blocks since the first one that is not
  older than seven days, the time between them, the warnings that began, and
  reorganizations deeper than 3 blocks. The hashrate, the miners and the straw
  so far are those of the moment.
- **If GitHub is away** the letter waits for it for three hours, and then goes
  without its lines. If the Barn is away it waits for as long as it is Monday.

### Q110. `zbus` repaired once more (2027-01-01)

RUSTSEC-2026-0752, new on this day, names `zbus` before 5.19.3 and 6.12.0: a
program that offers a service on D-Bus could lock up. The wallet offers none,
and neither version is built into it for Linux or for Windows, as with Q108. The
lock file goes to 5.19.3 and 6.12.0.
