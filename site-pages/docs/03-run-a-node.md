# Run a node

One command starts a node that finds the network, downloads the chain and keeps it current:

```
scarecrowd
```

The node connects to the two public seeds on its own. Leave it running. You can start it before the test network starts: it waits, and so does its miner. A new node catches up in seconds to minutes, depending on how long the network has been running.

It keeps everything in `.scarecrow/testnet` in your home folder. `--data-dir` names another folder.

## In the wallet

The wallet with a window runs this node for you, and its Node screen shows what the node does, in five tabs:

- **Overview:** its height, its peers, the disk it uses, and a button that restarts it.
- **Peers:** each node it talks to, which side called, how fast it answers, what passes each way, and how far its chain is. You can disconnect one, or refuse it for a day. The node itself refuses a peer for a day when it sends work that isn't real.
- **Traffic:** what the line carries now, in the last hour and since midnight, and what it was for. An upload limit is shared fairly among the nodes that ask you for shares and blocks, whether they are catching up or want a single one: a node that keeps asking waits behind the others, and a newcomer is answered soon. It is an average: one large answer may still go out at full speed, and then the next ones wait. With a limit or without, each node gets at most 256 KiB a second of answers from you. Your own shares and blocks, and new ones passed on, are never held back.
- **Console:** a few commands that read the chain, your balance and your history, and switch mining on and off. It knows each command by name and refuses everything else. It can't send straw, sign, show or take your words, take your passphrase, or change the address that mining pays to. Anyone who tells you to type something there to get straw is lying.
- **Log:** the node's last lines.

## Ports

| Port      | Used for                                   | Open it?                                                                                         |
| --------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 28280 TCP | Talking to other nodes                     | Optional. Opening it inbound on your router lets other nodes reach you, which helps the network. |
| 28281 TCP | The RPC, for the wallet and your own tools | Never. It listens on 127.0.0.1 only.                                                             |

## Options

| Option                                     | What it does                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `--network testnet`                        | Chooses the test network. It is the only network for now, so you can leave it out.                            |
| `--data-dir <path>`                        | Where the chain, the shares and the RPC token are kept. The default is `~/.scarecrow/testnet`.                |
| `--seed <address>`                         | Connects to a seed you name instead of the built-in two, such as `/ip4/192.0.2.1/tcp/28280`. May be repeated. |
| `--listen <ip:port>`                       | Where to accept other nodes. May be repeated. The default is port 28280 on every IPv4 address.                |
| `--mine`, `--address`, `--threads`         | Mining. See [Mine](/docs/mine).                                                                               |
| `--rpc-bind <ip:port>`                     | Moves the RPC to another loopback address                                                                     |
| `--rpc-public` and its certificate options | A read-only RPC for explorers. See [Run a public node](/docs/public-node).                                    |

If you name one `--listen` address, the node also makes its outgoing connections from it. With an IPv4 address there and no IPv6 one, it makes no IPv6 connections.

## Check that it is working

Ask the node for its state through the RPC. It writes a new token to `rpc-cookie` in its data directory each time it starts:

```
curl -s http://127.0.0.1:28281/ \
  -H "Authorization: Bearer $(cat ~/.scarecrow/testnet/rpc-cookie)" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"get_info"}'
```

In the answer, `best_block` holds the best block's height, `peers` is the number of connected nodes, and `syncing` turns `false` once the node has caught up. All of it is in the [RPC reference](/docs/rpc).

## When it says it is outdated

"The network has moved on to rules this version doesn't know. Get the newest release." means that the network's rules changed at a block announced ahead of time, and this version doesn't have the new ones. The node can't follow the chain any more. What it mines is lost, and after about two hours its miner stops by itself. Install the newest version from the [download page](/docs/download). Your keys and your straw stay as they are.

"Your peers may run newer rules. Look for a new release." is a hint. Most of the nodes yours connected to offer blocks it can't check. That happens when the rules changed in a way this version can't recognize, but somebody could also fake it, so the miner goes on. Look at the [download page](/docs/download) for a newer version, and install it only from there.

## Keep it running

On a Linux server, run the node as a service so it restarts with the machine. The repository's [docs/running-a-node.md](https://github.com/Th3farm3r/scarecrow/blob/main/docs/running-a-node.md) has a systemd service file and the steps. Keep the computer's clock synchronized: the network refuses blocks and shares stamped more than 60 seconds in the future.
