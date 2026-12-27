// The built site over a local network: every page as it comes without
// JavaScript, and the API, compared with what the node itself says.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fill, listen, newFolder, startBarn, startSite, until } from "./barn.mjs";

const STRAW = 100_000_000n;
let barn;

before(async () => {
  barn = await startBarn("transfers");
  await fill(barn);
});
after(() => barn?.stop());

const transfer = async () => {
  const { latest_blocks } = await barn.json("/api/status");
  const { height } = latest_blocks.find((block) => block.transactions > 0);
  return (await barn.json(`/api/block/${height}`)).transactions[0];
};

test("the home page shows the network as the node has it", async () => {
  const { status, html } = await barn.page("/");
  assert.equal(status, 200);
  const info = await barn.network.ask("get_info");
  const now = await barn.json("/api/status");
  assert.equal(now.height, info.best_block.height);
  assert.equal(now.block_difficulty, info.block_difficulty);
  assert.equal(now.share_difficulty, info.share_difficulty);
  assert.equal(
    now.treasury_balance,
    (await barn.network.ask("get_account", now.treasury)).balance,
  );
  assert.ok(html.includes(`href="/block/${info.best_block.height}"`));
  assert.deepEqual(now.peer_versions, info.peer_versions);
  const [version] = Object.keys(info.peer_versions);
  assert.ok(html.includes("Nodes, not hashrate.") && html.includes(version));
  assert.ok(html.includes(Number(info.block_difficulty).toLocaleString("en-US")));
  for (const words of [
    "Test network",
    "Do not buy straw.",
    "Hashrate",
    "Treasury",
    "burned",
  ]) {
    assert.ok(html.includes(words), words);
  }
});

test("a block shows its header, share, transactions and payouts", async () => {
  const { block_height } = await transfer();
  const real = await barn.network.ask("get_block", block_height);
  const ours = await barn.json(`/api/block/${block_height}`);
  assert.equal(ours.id, real.id);
  assert.equal(ours.tx_root, real.share.candidate.tx_root);
  assert.equal(ours.share_height, real.share.share_height);
  assert.deepEqual(
    ours.transactions.map(({ id, amount, fee }) => ({ id, amount, fee })),
    real.transactions.map(({ id, amount, fee }) => ({ id, amount, fee })),
  );
  const sorted = (payouts) => payouts.map((one) => Object.values(one).join()).sort();
  assert.deepEqual(
    sorted(ours.payouts.map(({ miner, amount }) => [miner, amount])),
    sorted(real.payouts.miners.map(({ address, amount }) => [address, amount])),
  );
  assert.equal(ours.unlocks_at_height, real.payouts.unlocks_at_height);
  assert.equal(ours.burned, real.payouts.burned);
  const around = ours.shares_around.map((share) => share.height);
  assert.ok(around.includes(ours.share_height) && around.length > 3);

  const { html } = await barn.page(`/block/${block_height}`);
  for (const { address } of real.payouts.miners) assert.ok(html.includes(address));
  for (const id of [real.id, real.share.candidate.state_root, real.transactions[0].id]) {
    assert.ok(html.includes(id));
  }
  assert.equal((await barn.page(`/block/${real.id}`)).status, 200, "by its ID too");
});

test("a share shows its candidate and its uncles, and an uncle shows its nephew", async () => {
  const { latest_shares } = await barn.json("/api/status");
  const id = latest_shares.find((share) => share.uncles > 0).id;
  const ours = await barn.json(`/api/share/${id}`);
  const real = await barn.network.ask("get_share", id);
  assert.deepEqual(
    ours.uncles.map((uncle) => uncle.id),
    real.uncles,
  );
  assert.equal(ours.state_root, real.candidate.state_root);
  const { html } = await barn.page(`/share/${id}`);
  assert.ok(html.includes(real.uncles[0]));
  const uncle = await barn.json(`/api/share/${real.uncles[0]}`);
  assert.equal(uncle.uncle_of, id);
  assert.match((await barn.page(`/share/${uncle.id}`)).html, /Uncle share/);
});

test("a transaction waits in the pool, then is in a block", async () => {
  await barn.tell("send 1 3 5000000");
  const { transactions } = await barn.network.ask("get_pool", 0);
  const { id } = transactions[0];
  assert.equal((await barn.json(`/api/transaction/${id}`)).status, "pool");
  assert.match((await barn.page(`/transaction/${id}`)).html, /waits to be included/);
  await barn.tell("blocks 0 2");
  const ours = await barn.json(`/api/transaction/${id}`);
  const real = await barn.network.ask("get_transaction", id);
  assert.equal(ours.status, "block");
  assert.equal(ours.block_height, real.block.height);
  assert.equal(ours.confirmations, 2);
  const { html } = await barn.page(`/transaction/${id}`);
  assert.ok(html.includes("0.05"));
  assert.ok(html.includes(ours.sender) && html.includes(ours.recipient));
});

test("an address shows the node's balance, its locks and its activity", async () => {
  const { sender } = await transfer();
  const real = await barn.network.ask("get_account", sender);
  const window = await barn.network.ask("get_share_window");
  const ours = await barn.json(`/api/address/${sender}`);
  assert.equal(ours.balance, real.balance);
  assert.deepEqual(ours.locked, real.locked);
  const mine = window.miners.find((miner) => miner.address === sender);
  assert.equal(ours.window.next_block_payout, mine.next_block_payout);
  assert.ok(ours.window.shares > 0);
  const { html } = await barn.page(`/address/${sender}`);
  assert.ok(html.includes((BigInt(real.balance) / STRAW).toLocaleString("en-US")));
  assert.ok(html.includes(real.locked[0].unlocks_at_height.toLocaleString("en-US")));

  const kinds = async (query) =>
    new Set(
      (await barn.json(`/api/address/${sender}${query}`)).activity.map(
        ({ kind }) => kind,
      ),
    );
  assert.deepEqual(await kinds("?show=transfers"), new Set(["sent", "received"]));
  assert.deepEqual(await kinds("?show=payouts"), new Set(["payout"]));
  assert.deepEqual(await kinds("?show=unlocks"), new Set(["release"]));
  const second = await barn.json(`/api/address/${sender}?page=2`);
  assert.ok(second.activity[0].block_height <= ours.activity.at(-1).block_height);
});

test("the field and the treasury agree with the node", async () => {
  const field = await barn.json("/api/field");
  const window = await barn.network.ask("get_share_window");
  assert.equal(field.miners.length, window.miners.length);
  const parts = field.miners.reduce((sum, { part }) => sum + part, 0);
  assert.ok(Math.abs(parts - 1) < 0.001);
  assert.equal(field.miners_last_day, 3);
  assert.ok(field.largest_over_time.length > 100);
  // Never a point for each share: the page would grow with the chain.
  assert.ok(field.largest_over_time.length <= 241, field.largest_over_time.length);
  const page = await barn.page("/field");
  assert.match(page.html, /the least that one miner may hold, not the most/);
  assert.match(page.html, /<svg[^>]*class="chart"/);

  const treasury = await barn.json("/api/treasury");
  const account = await barn.network.ask("get_account", treasury.address);
  assert.equal(treasury.balance, account.balance);
  const { html } = await barn.page("/treasury");
  assert.ok(html.includes(treasury.daily_income[0].day));
});

test("search finds heights, IDs and addresses, and works without JavaScript", async () => {
  const { id, block_height, sender } = await transfer();
  const { latest_shares, block } = await barn.json("/api/status");
  const only = latest_shares.find((share) => share.block_height === null).id;
  const to = async (text) => {
    const { headers } = await barn.get(`/search?q=${encodeURIComponent(text)}`);
    return headers.get("location");
  };
  assert.equal(await to(String(block_height)), `/block/${block_height}`);
  assert.equal(await to(block_height.toLocaleString("en-US")), `/block/${block_height}`);
  assert.equal(await to(` ${block.toUpperCase()} `), `/block/${block}`);
  assert.equal(await to(only), `/share/${only}`);
  assert.equal(await to(id), `/transaction/${id}`);
  assert.equal(await to(sender.toUpperCase()), `/address/${sender}`);
  for (const nothing of [
    "99999999",
    "f".repeat(64),
    `${sender.slice(0, -1)}x`,
    "<b>hello",
  ]) {
    const { status, html } = await barn.page(`/search?q=${encodeURIComponent(nothing)}`);
    assert.equal(status, 200, nothing);
    assert.match(html, /Nothing found/);
    assert.ok(!html.includes("<b>hello"));
    assert.equal(
      (await barn.get(`/api/search?q=${encodeURIComponent(nothing)}`)).status,
      404,
    );
  }
});

test("every link inside the Barn leads somewhere, and no page shows a broken value", async () => {
  const seen = new Set(["/"]);
  const waiting = ["/"];
  let read = 0;
  while (waiting.length > 0 && read < 250) {
    const path = waiting.shift();
    const { status, html } = await barn.page(path);
    read += 1;
    assert.equal(status, 200, path);
    const text = html
      .replaceAll(/<script.*?<\/script>/gs, "")
      .replaceAll(/<[^>]+>/g, " ");
    assert.doesNotMatch(text, /\b(undefined|NaN|null|Infinity)\b|\[object/, path);
    assert.match(text, /Test network/, path);
    for (const [, link] of html.matchAll(/<a [^>]*href="(\/[^"#]*)"/g)) {
      const next = link.replaceAll("&amp;", "&");
      if (!seen.has(next)) {
        seen.add(next);
        waiting.push(next);
      }
    }
  }
  assert.ok(read > 100, `${read} pages`);
});

test("what is not there is said to be not there", async () => {
  for (const path of [
    "/block/9999999",
    "/block/x",
    `/share/${"0".repeat(64)}`,
    "/nothing",
  ]) {
    assert.equal((await barn.get(path)).status, 404, path);
  }
  for (const path of ["/block/-1", "/share/x", "/transaction/x", "/address/tscrw1x"]) {
    const response = await barn.get(`/api${path}`);
    assert.equal(response.status, 404, path);
    assert.ok((await response.json()).error);
  }
});

test("the API holds one address to its limit, and no other", async () => {
  const from = (who) => barn.get("/api/status", { headers: { "x-real-ip": who } });
  const statuses = [];
  for (let i = 0; i < 125; i += 1) statuses.push((await from("203.0.113.7")).status);
  assert.deepEqual(statuses.slice(0, 120), Array(120).fill(200));
  assert.ok(statuses.includes(429));
  const refused = await until("the limit holds", async () => {
    const response = await from("203.0.113.7");
    return response.status === 429 && response;
  });
  assert.ok(Number(refused.headers.get("retry-after")) >= 1);
  assert.equal((await from("203.0.113.8")).status, 200);
});

test("pages share the API's limit, one for each address", async () => {
  const who = { headers: { "x-real-ip": "203.0.113.9" } };
  const page = () => barn.get("/treasury", who);
  const api = () => barn.get("/api/status", who);
  // 70 pages and 70 answers at once: each is under 120, together they are
  // not. Apart, none would be refused.
  const all = await Promise.all(
    Array.from({ length: 140 }, (_, i) =>
      (i % 2 ? page() : api()).then((r) => [i % 2, r]),
    ),
  );
  const refused = all.filter(([, response]) => response.status === 429);
  assert.ok(refused.length >= 10, `${refused.length} refused`);
  assert.ok(all.every(([, response]) => [200, 429].includes(response.status)));
  // Pages are refused now, and say so. The bucket fills again at 2 a
  // second, so of ten asked at once, one or two may pass.
  const after = await Promise.all(Array.from({ length: 10 }, page));
  const late = after.find((response) => response.status === 429);
  assert.ok(late, after.map((response) => response.status).join(" "));
  assert.ok(Number(late.headers.get("retry-after")) >= 1);
  assert.match(await late.text(), /at most 120 pages and answers a minute/i);
  // Another address is not.
  assert.equal(
    (await barn.get("/treasury", { headers: { "x-real-ip": "203.0.113.10" } })).status,
    200,
  );
});

test("the event stream tells of each new share and block", async () => {
  const stream = await listen(barn);
  assert.equal(stream.response.headers.get("content-type"), "text/event-stream");
  const before = (await barn.json("/api/status")).share_height;
  await barn.tell("blocks 1 1", "mine 2 3");
  const now = await barn.json("/api/status");
  const shares = () => stream.events.filter(({ type }) => type === "share");
  await until("the events arrive", () => shares().at(-1)?.height === now.share_height);
  assert.deepEqual(
    shares().map(({ height }) => height),
    Array.from({ length: now.share_height - before }, (_, i) => before + 1 + i),
  );
  const blocks = stream.events.filter(({ type }) => type === "block");
  assert.equal(blocks.at(-1).height, now.height);
  await stream.close();
});

test("there are no cookies, no name of the software and a short sitemap", async () => {
  const response = await barn.get("/");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("x-powered-by"), null);
  const { html } = await barn.page("/sitemap.xml");
  assert.match(html, /https:\/\/barn\.example\/field/);
  assert.ok(html.match(/<loc>/g).length < 10);
});

test("without its node the Barn shows its records, and says what it cannot know", async () => {
  const { sender, block_height } = await transfer();
  const away = await startSite(barn.database, "http://127.0.0.1:1");
  try {
    for (const path of ["/", "/field", "/treasury", `/address/${sender}`]) {
      const { status, html } = await away.page(path);
      assert.equal(status, 200, path);
      assert.match(html, /the node is not answering/, path);
    }
    assert.equal((await away.page(`/block/${block_height}`)).status, 200);
    assert.equal((await away.json("/api/status")).treasury_balance, null);
  } finally {
    await away.stop();
  }
});

test("before the first block the Barn says so", async () => {
  const folder = newFolder();
  const early = await startSite(join(folder.path, "barn.db"), barn.network.node);
  try {
    assert.match((await early.page("/")).html, /filling its records/);
    assert.equal((await early.get("/api/status")).status, 503);
  } finally {
    await early.stop();
    folder.remove();
  }
});
