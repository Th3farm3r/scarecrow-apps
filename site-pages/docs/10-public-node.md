# Run a public node

A public RPC serves the chain's public data to explorers and other tools, read-only, over TLS:

```
scarecrowd \
  --rpc-public 0.0.0.0:28282 \
  --rpc-public-cert /etc/scarecrow/cert.pem \
  --rpc-public-key /etc/scarecrow/key.pem
```

- It serves only the methods marked Yes under Public RPC in the [RPC reference](/docs/rpc). Sending transfers and controlling the miner are never available on it, and it needs no token.
- On any address other than loopback, it requires a certificate and key, and speaks TLS 1.3 only. The node refuses to start without them.
- A renewed certificate takes effect when the node restarts.
- Behind a reverse proxy, put the public RPC on a loopback address and have the proxy send a loopback `Host` header, such as `127.0.0.1`.
- Each IP address may hold 8 WebSocket connections. Connections through a proxy on the same machine count only toward the total of 256, so the proxy should limit its own clients.

The full RPC never leaves loopback. The node refuses to start if `--rpc-bind` names any other address.
