# RPC reference

The node answers JSON-RPC 2.0 over HTTP and WebSocket on one port, `127.0.0.1:28281` by default.

## Rules for every call

- **Token.** Send `Authorization: Bearer <token>`, with the token from `rpc-cookie` in the node's data directory. It changes every time the node starts. Without it the answer is HTTP 401.
- **Host.** The node refuses a request whose `Host` header names an address it doesn't serve, with HTTP 403, and it sends no CORS headers. Web pages in your browser can't call it.
- **Parameters** are given by position, as a list: `"params":[120]`.
- **Big numbers are strings.** Amounts (in wisps), share nonces, weights and difficulties are decimal strings, because JavaScript can't hold them exactly. Heights, timestamps, account nonces, sizes and counts are numbers.
- **IDs and addresses.** IDs are 64 hex digits. Addresses are Bech32m.
- **Errors.** Code 1 means not found, 2 means the transfer was refused, 3 means the node is stopping, 4 means the miner cannot start, and -32602 means a wrong parameter.

## Methods

| Method               | Takes                                    | Returns                                                                                                                                                    | Public RPC |
| -------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `get_info`           | Nothing                                  | Best block and share, difficulties, peer count, sync state, clock warning, whether this version is outdated or may be, RandomX mode                        | Yes        |
| `get_block`          | A height (number) or an ID (string)      | The block, its transactions, and what it paid each miner                                                                                                   | Yes        |
| `get_share`          | An ID                                    | The share, its candidate block and its uncles                                                                                                              | Yes        |
| `get_account`        | An address                               | Balance, nonce, next nonce counting waiting transfers, whether its key is stored, locked buckets with unlock heights                                       | Yes        |
| `get_share_window`   | Nothing                                  | The payout window summed by miner, with each miner's part of the next block                                                                                | Yes        |
| `get_transaction`    | An ID                                    | The transfer, and whether it is waiting (`pool`), in a block (`block`, with height), or `unknown`                                                          | Yes        |
| `get_pool`           | A page number, from 0, or nothing        | Waiting transfers in pages of 500, highest fee per byte first, with the total and page count                                                               | Yes        |
| `subscribe`          | Nothing (WebSocket only)                 | Events for each new share, new block and change of best chain                                                                                              | Yes        |
| `submit_transaction` | A signed transfer, Borsh-encoded, in hex | Its ID, or the reason it was refused                                                                                                                       | No         |
| `get_mining_status`  | Nothing                                  | Whether it mines, address, threads, hashrate, shares and blocks found, estimated payout, and `begins_at`: before the network starts, when the miner begins | No         |
| `start_mining`       | An address and a number of threads       | The same as `get_mining_status`                                                                                                                            | No         |
| `stop_mining`        | Nothing                                  | The same as `get_mining_status`                                                                                                                            | No         |

`get_transaction` looks through waiting transfers and the last 5,040 blocks, one week. Older transfers report `unknown`, because the node keeps no transaction index. An explorer such as the Barn keeps the full history.

## Example answers

These come from a small network on one machine, so the numbers are not those of the test network.

`get_info`:

```
{"jsonrpc":"2.0","id":1,"result":{
  "version":"scarecrowd/0.1.0","network":"testnet",
  "best_block":{"height":6453,"id":"ed2946cf…"},
  "best_share":{"height":6632,"id":"ed2946cf…"},
  "block_difficulty":"6880","share_difficulty":"1550",
  "peers":2,"syncing":false,"clock_warning":false,"outdated":false,"maybe_outdated":false,
  "randomx_mode":"light","randomx_jit":true,"enough_memory_to_mine":true,
  "pool_transactions":0}}
```

`get_account`, with `"params":["tscrw1qdgdfsr5ptvy57m3pw40a3vkxp9kcff4htdgkt7ug5ysla9axzxtgjnmz2w"]`:

```
{"jsonrpc":"2.0","id":1,"result":{
  "address":"tscrw1qdgdfsr5ptvy57m3pw40a3vkxp9kcff4htdgkt7ug5ysla9axzxtgjnmz2w",
  "balance":"3588853941","nonce":0,"next_nonce":0,"key_stored":false,
  "locked":[{"day":1,"amount":"10781494431","unlocks_at_height":6480},
            {"day":2,"amount":"17972510527","unlocks_at_height":7200}],
  "at_height":6453}}
```

In `get_block`, the part that says what the block paid:

```
"payouts":{"reward":"298750000","fees":"0","treasury":"29875000","burned":"0",
  "unlocks_at_height":11520,
  "miners":[{"address":"tscrw1qyfwlx8h…","amount":"8208117"}]}
```

`get_transaction`, for an ID the node does not know:

```
{"jsonrpc":"2.0","id":1,"result":{"status":"unknown","block":null,"transaction":null}}
```

## Events

A `subscribe` connection receives every share, block and best-chain change in order. `type` says which it is:

| `type`       | Carries                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `share`      | `id`, `height`, and `is_block`, which says whether it is also a block                                                                           |
| `block`      | `id`, `height`                                                                                                                                  |
| `best_chain` | `best` (the new best block, with height and ID), `previous` (the ID of the one before), `undone` (how many blocks of the old chain were undone) |

A subscriber that falls more than 1,024 events behind loses the oldest. On the public RPC, each IP address may hold 8 WebSocket connections, and the node accepts 256 in all.
