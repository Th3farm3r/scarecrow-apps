# Putting the bot online

For the Farmer. The bot runs on the Barn's server as its own system user,
`scarecrow-bot`. The Barn must be online first.

| What          | Where                                                          |
| ------------- | -------------------------------------------------------------- |
| Programs      | `/opt/scarecrow-bot/<version>`, with `current` pointing to one |
| The two keys  | `/etc/scarecrow-bot/keys.env`, for the bot's user alone        |
| Settings      | `/etc/scarecrow-bot/config.json`                               |
| Scam patterns | `/etc/scarecrow-bot/scam-patterns.txt`                         |
| Insults       | `/etc/scarecrow-bot/insults.txt`                               |
| Its memory    | `/var/lib/scarecrow-bot/bot.db`                                |
| Weekly report | `/var/lib/scarecrow-bot/reports/`, every Monday                |
| Logs          | `journalctl --namespace=scarecrow -u scarecrow-bot`            |

## 1. The Discord server

1. These text channels must exist: `#rules`, `#general`, `#off-topic`,
   `#wallet-and-node-help`, `#network-status`, `#appeals` and `#mod-log`.
   Only the bot writes in `#network-status`, and in `#weekly-letter` if there
   is one: without it the bot posts no letter, and says so in `#mod-log`. Only Helpers and the bot see
   `#mod-log` and write there, and Helpers type `/undo` in it.
2. Two roles must exist: `Helper` and `Newcomer`. In every public channel, deny
   `Newcomer` the permission **Send Messages**. For `Helper`, switch on **Allow
   anyone to @mention this role**: without it the bot's alerts notify nobody. A
   mention reaches only those who have the role, and owning the server does not
   count, so give it to whoever should hear them. The bot itself never gets the
   permission to mention everyone.
3. The rules are read from `#rules`. One of them must say that the bot can
   delete spam, time people out and kick.

## 2. The bot's account

At <https://discord.com/developers/applications>:

1. **New Application**, named `Scarecrow`.
2. **Bot**: switch **Public Bot** off. Switch on **Server Members Intent** and
   **Message Content Intent**. Leave **Presence Intent** off.
3. **Bot**, **Reset Token**: copy the token for step 3. Show it to nobody, and
   never put it in a chat.
4. Open this address with your application's ID in it, and add the bot to the
   server:
   `https://discord.com/oauth2/authorize?client_id=<application ID>&scope=bot+applications.commands&permissions=1099780156418`
5. **Server Settings**, **Roles**: drag the bot's role above `Newcomer` and
   below `Helper`.

The permissions are: kick members, time out members, manage messages, manage
roles, view channels, send messages, embed links, read message history. The bot
refuses to start if it can ban, or has Administrator, Manage Server or Manage
Channels.

At <https://platform.claude.com>, make an API key for the bot alone, and set a
monthly spending limit there. The bot itself stops at US$1 a day.

## 3. The server, the first time

`bot-<version>.tar.gz` is what `bot/deploy/pack.sh` made. Compare its SHA-256
first. As root:

```
useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin scarecrow-bot
mkdir -p /opt/scarecrow-bot /etc/scarecrow-bot
tar -C /opt/scarecrow-bot --no-same-owner -xzf bot-<version>.tar.gz
ln -sfn bot-<version> /opt/scarecrow-bot/current

cd /opt/scarecrow-bot/current/bot
install -m 644 deploy/scarecrow-bot-source.nft /etc/scarecrow-bot/source.nft
install -m 644 config.example.json /etc/scarecrow-bot/config.json
install -m 644 scam-patterns.txt insults.txt /etc/scarecrow-bot/
install -m 644 deploy/scarecrow-bot.service deploy/scarecrow-bot-source.service /etc/systemd/system/
install -o scarecrow-bot -g scarecrow-bot -m 600 /dev/null /etc/scarecrow-bot/keys.env
nano /etc/scarecrow-bot/keys.env
nano /etc/scarecrow-bot/config.json
```

`keys.env` holds two lines:

```
DISCORD_TOKEN=...
ANTHROPIC_API_KEY=...
```

In `config.json`, `server` is the server's ID. In Discord, switch on **User
Settings**, **Advanced**, **Developer Mode**, then right-click the server and
choose **Copy Server ID**.

The bot's connections must leave from the project's address. Check that before
it starts:

```
systemctl daemon-reload
systemctl enable --now scarecrow-bot-source
runuser -u scarecrow-bot -- curl -s https://checkip.amazonaws.com
```

It must print `51.222.73.158`. If it prints anything else, stop here. The bot
also binds that address itself, from `BOT_SOURCE_ADDRESS` in
`scarecrow-bot.service`: if it is not on the machine, the bot stops and says so
in its log (Q92). Then:

```
systemctl enable --now scarecrow-bot
journalctl --namespace=scarecrow -u scarecrow-bot -n 20
```

The log must end with `ready: trial, nothing is done to anyone`. Otherwise it
says what is missing.

## 4. The trial week

With `"act": false` the bot answers, and tells the network's news. It punishes
nobody, and holds no newcomer: `#mod-log` says what it would have done. Read it
for a week. If it was right, set `"act": true` and restart the bot.

## 5. At the test network's start

Until then `"started"` is false, and the bot tells nothing of the chain: no
news in `#network-status`, and `/status`, `/block`, `/address` and `/warnings`,
like its answers, say that the test network hasn't started. At the start, once
the Barn follows the real test network, add `"started": true` to `config.json`
and restart the bot. It forgets what it saw before, and what stands at that
moment is not news.

## Later

- **The weekly letter** goes to `#weekly-letter` every Monday at 17:00 UTC. Its
  numbers come from the Barn, and its lines from `bot/letters/` in the
  repository, which has a file for each Monday once the Farmer approved it.
- **A wrong action:** a Helper types `/undo` with its number from `#mod-log`.
- **A new scam:** add a line to `scam-patterns.txt`. The bot reads it again by
  itself.
- **A rude message the bot missed:** a Helper, or two members, put a 🚩 on it. A
  word it should notice goes into `insults.txt`.
- **Another setting:** `bot/src/config.ts` lists them all. Restart the bot after
  a change.
- **A new version**, also after a change to the documentation:

  ```
  tar -C /opt/scarecrow-bot --no-same-owner -xzf bot-<version>.tar.gz
  ln -sfn bot-<version> /opt/scarecrow-bot/current
  systemctl restart scarecrow-bot
  ```

  If its release notes say that the units changed, install them first:

  ```
  install -m 644 /opt/scarecrow-bot/current/bot/deploy/scarecrow-bot.service \
      /opt/scarecrow-bot/current/bot/deploy/scarecrow-bot-source.service /etc/systemd/system/
  systemctl daemon-reload
  systemctl restart scarecrow-bot-source scarecrow-bot
  ```

- **Stop it at once:** `systemctl stop scarecrow-bot`. Nothing else depends on
  it.
- **A key got out:** reset it where it was made, change `keys.env`, restart.

## To remove it

```
systemctl disable --now scarecrow-bot scarecrow-bot-source
nft delete table inet scarecrow_bot_source
rm /etc/systemd/system/scarecrow-bot.service /etc/systemd/system/scarecrow-bot-source.service
systemctl daemon-reload
rm -r /opt/scarecrow-bot /etc/scarecrow-bot /var/lib/scarecrow-bot
userdel scarecrow-bot
```
