# Putting the Barn online

For the Farmer, as root on the server that holds the project's own address. The
Barn runs as its own system user, `scarecrow-barn`, and speaks only to the node
on the same machine.

| What     | Where                                                           |
| -------- | --------------------------------------------------------------- |
| Programs | `/opt/scarecrow-barn/<version>`, with `current` pointing to one |
| Database | `/var/lib/scarecrow-barn/barn.db`                               |
| Services | `scarecrow-barn-indexer`, `scarecrow-barn-web`                  |
| Ports    | 28282 (the node), 28300 (the site), both on 127.0.0.1           |
| Logs     | `journalctl --namespace=scarecrow`                              |

## Before

1. The node must be synced, and serve its read methods to this machine. Add
   `--rpc-public 127.0.0.1:28282` to the end of `ExecStart` in its service,
   then `systemctl daemon-reload` and `systemctl restart scarecrowd`.
2. The certificate must cover the subdomain. This must say that it matches:
   `openssl x509 -noout -checkhost barn.donotbuystraw.com -in /etc/ssl/cloudflare/donotbuystraw.com.pem`
3. In Cloudflare, add the record `barn`, type A, to 51.222.73.158, with the
   proxy on (orange cloud).

## The first time

`barn-<version>.tar.gz` is what `barn/deploy/pack.sh` made. Compare its SHA-256
first.

```
useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin scarecrow-barn
mkdir -p /opt/scarecrow-barn
tar -C /opt/scarecrow-barn --no-same-owner -xzf barn-<version>.tar.gz
ln -sfn barn-<version> /opt/scarecrow-barn/current

cd /opt/scarecrow-barn/current/deploy
install -m 644 scarecrow-barn-indexer.service scarecrow-barn-web.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now scarecrow-barn-indexer scarecrow-barn-web
curl -s http://127.0.0.1:28300/api/status

./cloudflare-ranges.sh
install -m 644 nginx-barn.conf /etc/nginx/sites-available/barn.donotbuystraw.com
ln -s ../sites-available/barn.donotbuystraw.com /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

`curl` must show the node's height. If `nginx -t` fails, remove the link in
`sites-enabled` and do not reload: the server's other sites stay as they are.

`cloudflare-ranges.sh` writes down which addresses are Cloudflare's, from
Cloudflare's own list. Run it again, then `systemctl reload nginx`, if
Cloudflare ever changes the list.

The firewall needs no change. It already lets only Cloudflare reach port 443 of
this address.

## A new version

```
tar -C /opt/scarecrow-barn --no-same-owner -xzf barn-<version>.tar.gz
ln -sfn barn-<version> /opt/scarecrow-barn/current
systemctl restart scarecrow-barn-indexer scarecrow-barn-web
```

To go back, point `current` at the version before and restart again.

## If something is wrong

- **The site says that it has no blocks yet:** look at the indexer's log.
- **The indexer says that the database is of another chain or version:** run it
  once by hand with `--rebuild`. The site can stay on.

  ```
  systemctl stop scarecrow-barn-indexer
  runuser -u scarecrow-barn -- /opt/scarecrow-barn/current/barn-indexer \
      --node 127.0.0.1:28282 --database /var/lib/scarecrow-barn/barn.db --rebuild
  ```

  Once it follows new shares, stop it with Ctrl+C and start the service.
- **Other thresholds for the hashrate warnings:** copy
  `barn/indexer/warnings.json` to `/etc/scarecrow-barn-warnings.json`, change it
  and add `--warnings /etc/scarecrow-barn-warnings.json` to the indexer's
  `ExecStart`.

## To remove it

```
systemctl disable --now scarecrow-barn-web scarecrow-barn-indexer
rm /etc/nginx/sites-enabled/barn.donotbuystraw.com /etc/nginx/sites-available/barn.donotbuystraw.com
nginx -t && systemctl reload nginx
rm -r /etc/nginx/cloudflare
rm /etc/systemd/system/scarecrow-barn-indexer.service /etc/systemd/system/scarecrow-barn-web.service
systemctl daemon-reload
rm -r /opt/scarecrow-barn /var/lib/scarecrow-barn
userdel scarecrow-barn
```
