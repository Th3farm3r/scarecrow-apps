import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bindSource, sourceAddress, sourceProblem } from "../src/source.ts";
import { root, startBench, until } from "./bench.ts";

// From here on, every connection of this process leaves from 127.0.0.2, as on
// the server from the project's address. The test's Discord and model listen
// on 127.0.0.3. The Barn's place, 127.0.0.1, is left out.
const OWN = "127.0.0.2";
bindSource(OWN);

async function listener(host: string) {
  const seen: string[] = [];
  const server = net.createServer((socket) => {
    seen.push(socket.remoteAddress ?? "");
    socket.destroy();
  });
  server.listen(0, host);
  await once(server, "listening");
  const { port } = server.address() as net.AddressInfo;
  return { port, seen, close: () => server.close() };
}

async function reach(socket: net.Socket) {
  await once(socket, "connect");
  socket.destroy();
}

test("every connection leaves from the project's address, but the Barn's", async () => {
  const away = await listener("127.0.0.3");
  const barn = await listener("127.0.0.1");
  try {
    await reach(net.connect({ host: "127.0.0.3", port: away.port }));
    await reach(net.connect(away.port, "127.0.0.3"));
    await reach(net.createConnection({ host: "127.0.0.3", port: away.port }));
    // Node's own fetch, as the model's client and GitHub's use.
    await fetch(`http://127.0.0.3:${away.port}/`).catch(() => null);
    await reach(net.connect({ host: "127.0.0.1", port: barn.port }));
    // IPv6 cannot be used from an IPv4 address: the bind fails, and nothing
    // is sent. (A documentation address, which leads nowhere anyway.)
    const v6 = net.connect({ host: "2001:db8::1", port: 443 });
    const [failed] = await once(v6, "error");
    assert.equal(
      (failed as NodeJS.ErrnoException).code,
      "EINVAL",
      "no IPv6 from an IPv4 address",
    );
    await until("all are seen", () => away.seen.length >= 4 && barn.seen.length >= 1);
    assert.deepEqual(new Set(away.seen), new Set([OWN]));
    assert.deepEqual(barn.seen, ["127.0.0.1"]);
  } finally {
    away.close();
    barn.close();
  }
});

test("Discord and the model see the bot come from the project's address", async () => {
  const bench = await startBench({ host: "127.0.0.3" });
  try {
    const { discord, model } = bench;
    const ann = discord.add("Ann");
    await bench.start();
    discord.write(ann, "general", `<@${discord.bot}> How do I mine?`);
    await until("an answer", () => discord.sent.length === 1);
    assert.deepEqual([...discord.from], [OWN], "the gateway and every request");
    assert.deepEqual([...model.from], [OWN]);
  } finally {
    await bench.stop();
  }
});

test("on the server the bot runs from its address alone, and stops when it is gone", async () => {
  assert.equal(sourceAddress({}), null, "in the tests, nothing is bound");
  assert.equal(sourceAddress({ BOT_SOURCE_ADDRESS: " 192.0.2.7 " }), "192.0.2.7");
  assert.throws(
    () => sourceAddress({ NODE_ENV: "production" }),
    /BOT_SOURCE_ADDRESS is not set/,
  );
  assert.throws(
    () => sourceAddress({ BOT_SOURCE_ADDRESS: "example.com" }),
    /not an IPv4/,
  );
  assert.equal(await sourceProblem(OWN), null);
  assert.match(
    (await sourceProblem("192.0.2.1")) ?? "",
    /^192\.0\.2\.1 is not an address of this machine \(EADDRNOTAVAIL\)/,
  );

  // The whole bot, as systemd starts it. It never gets a key, so it could log
  // in nowhere even if the check were missing.
  const folder = mkdtempSync(join(tmpdir(), "scarecrow-bot-source-"));
  writeFileSync(
    join(folder, "config.json"),
    JSON.stringify({ server: "123456789012345678" }),
  );
  const start = (extra: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, [join(root, "bot/src/main.ts")], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        BOT_CONFIG: join(folder, "config.json"),
        BOT_STATE: folder,
        ...extra,
      },
      encoding: "utf8",
      timeout: 30_000,
    });
  const gone = start({ BOT_SOURCE_ADDRESS: "192.0.2.1" });
  assert.equal(gone.status, 1);
  assert.match(gone.stderr, /192\.0\.2\.1 is not an address of this machine/);
  const none = start({});
  assert.equal(none.status, 1);
  assert.match(none.stderr, /BOT_SOURCE_ADDRESS is not set/);
});

test("the units give the bot the address of the firewall's rule, and the rule comes back after the firewall", () => {
  const deploy = (name: string) => readFileSync(join(root, "bot/deploy", name), "utf8");
  const ruled = deploy("scarecrow-bot-source.nft").match(/snat ip to ([\d.]+)/)?.[1];
  assert.ok(ruled);
  assert.match(
    deploy("scarecrow-bot.service"),
    new RegExp(`^Environment=BOT_SOURCE_ADDRESS=${ruled}$`, "m"),
  );
  const source = deploy("scarecrow-bot-source.service");
  assert.match(source, /^PartOf=nftables\.service$/m);
  assert.match(source, /^ReloadPropagatedFrom=nftables\.service$/m);
  assert.match(
    source,
    /^ExecReload=\/usr\/sbin\/nft -f \/etc\/scarecrow-bot\/source\.nft$/m,
  );
});
