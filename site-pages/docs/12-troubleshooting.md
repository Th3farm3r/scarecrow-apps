# Troubleshooting

| What you see                                                | Likely cause                                                                    | What to do                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The node finds no peers                                     | Outgoing connections to port 28280 are blocked                                  | Allow outgoing TCP to port 28280, or name a seed with `--seed`                           |
| "cannot listen on", and the node ends                       | Another program uses port 28280, often a second node                            | Stop the other one, or choose another port with `--listen`                               |
| Your blocks or shares are refused as being in the future    | Your clock is more than 60 seconds fast                                         | Turn on clock synchronization (NTP or chrony)                                            |
| Your node was disconnected and can't reconnect for a day    | It sent work that failed the proof-of-work check, which earns a 24-hour ban     | Check that you run an official release, then wait or restart from a clean data directory |
| "is not an address" when you start the miner                | The address is mistyped, or it is from another network                          | Copy it again. Test network addresses start with `tscrw1`.                               |
| The miner doesn't start, or the computer runs out of memory | The miner needs about 2.5 GB of free memory                                     | Close other programs or mine on a machine with more memory                               |
| Hashrate is lower than expected                             | Too few threads, the laptop is on battery, or other programs need the processor | Raise `--threads`, plug in, or check what else is running                                |
| The RPC answers 401                                         | The token is missing or old                                                     | Read `rpc-cookie` again. It changes every time the node starts.                          |
| The RPC answers 403                                         | The `Host` header names an address the node doesn't serve                       | Call `127.0.0.1` directly, not a host name                                               |
| `send` says that no address holds enough                    | Your straw is still locked, or spread over several addresses                    | Run `scarecrow-cli balance` to see what each address holds and when the rest unlocks     |

Still stuck? Ask in the Discord's #wallet-and-node-help channel with your version, your operating system and the log lines around the problem. Nobody there will ever need your 24 words or your passphrase.
