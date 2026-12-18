// One miner and the hashrate are pushed past every threshold and back. The
// pages, the API and the event stream must say the same, and say it in time.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { listen, startBarn, until } from "./barn.mjs";

let barn;
let stream;

before(async () => {
  barn = await startBarn("steady");
  stream = await listen(barn);
});
after(async () => {
  await stream?.close();
  await barn?.stop();
});

/** What stands, as "cause level", in one order. */
const standing = async () => {
  const now = await barn.json("/api/warnings");
  return now.standing.map(({ cause, level }) => `${cause} ${level}`).sort();
};

/** Mines until `cause` stands at `level`, or until nothing of it does. */
async function mineUntil(who, cause, level) {
  for (let tries = 0; tries < 400; tries += 1) {
    const now = (await standing()).filter((one) => one.startsWith(cause));
    if (level ? now.includes(`${cause} ${level}`) : now.length === 0) return;
    await barn.tell(`mine ${who} 15`);
  }
  throw new Error(`${cause} never came to ${level}`);
}

const banner = async (path) =>
  /<aside class="banner banner-(\w+)"[^>]*>(.*?)<\/aside>/s.exec(
    (await barn.page(path)).html,
  );

const PAGES = ["/", "/blocks", "/treasury", "/field", "/search"];

test("with an eighth each, nothing stands", async () => {
  assert.deepEqual(await standing(), []);
  assert.equal((await barn.json("/api/warnings")).level, null);
  assert.deepEqual((await barn.json("/api/warnings")).not_measured, []);
  assert.match((await barn.page("/field")).html, /No warning stands/);
  assert.equal(await banner("/"), null);
});

test("a notice is on The field only", async () => {
  await mineUntil(0, "part", "notice");
  assert.deepEqual(await standing(), ["part notice"]);
  for (const path of PAGES) assert.equal(await banner(path), null, path);
  const { html } = await barn.page("/field");
  assert.match(html, /One miner has found 2[5-9]\.\d% of the work in the last \d+ hours/);
  assert.equal((await barn.json("/api/status")).warning.level, "notice");
});

test("a warning is a banner on every page", async () => {
  await mineUntil(0, "part", "warning");
  for (const path of PAGES) {
    const [, level, words] = await banner(path);
    assert.equal(level, "warning", path);
    assert.match(words, /found 4\d\.\d% of the work/);
    assert.match(words, /A miner with more than half could rewrite recent blocks/);
    assert.match(words, /href="\/field"/);
  }
});

test("an alert says that this miner could rewrite recent blocks", async () => {
  await mineUntil(0, "part", "alert");
  for (const path of PAGES) {
    const [, level, words] = await banner(path);
    assert.equal(level, "alert", path);
    assert.match(words, /This miner could rewrite recent blocks/);
    assert.doesNotMatch(words, /attack/i);
  }
  const { miner, now_miner } = (await barn.json("/api/warnings")).standing[0];
  assert.equal(miner, now_miner);
  assert.ok((await barn.page("/field")).html.includes(miner));
});

test("a deep reorganization is told and listed", async () => {
  await barn.tell("split", "blocks 0 5", "lose 7", "heal");
  const { reorganizations } = await barn.json("/api/warnings");
  assert.equal(reorganizations.length, 1);
  assert.equal(reorganizations[0].depth, 5);
  assert.ok((await barn.page("/field")).html.includes(reorganizations[0].new_block));
  const told = await until("the event", () =>
    stream.events.find(({ type }) => type === "reorganization"),
  );
  assert.equal(told.depth, 5);
});

test("a surge is raised, and everything clears again", async () => {
  await barn.tell("rate 8");
  await mineUntil("all", "surge", "warning");
  assert.match(
    (await barn.page("/field")).html,
    /hashrate over the last hour is \d\.\d times its average/,
  );
  await barn.tell("rate 1");
  // Seven miners take turns until the first has an eighth again.
  await mineUntil("all", "surge", null);
  await mineUntil("all", "part", null);
  assert.deepEqual(await standing(), []);
  assert.equal(await banner("/"), null);
});

test("the event stream told of every level raised and cleared, as the API has it", async () => {
  const { history } = await barn.json("/api/warnings");
  const told = await until("the last events", () => {
    const events = stream.events.filter(({ type }) => type === "warning");
    return events.length >= 2 * history.length && events;
  });
  for (const [cause, levels] of [
    ["part", ["notice", "warning", "alert"]],
    ["surge", ["notice", "warning"]],
  ]) {
    for (const level of levels) {
      const of = (list) =>
        list.filter((one) => one.cause === cause && one.level === level);
      const stored = of(history).toSorted((a, b) => a.started_at - b.started_at);
      const events = of(told);
      assert.ok(stored.length > 0, `${cause} ${level}`);
      assert.deepEqual(
        events.map(({ raised }) => raised),
        stored.flatMap(() => [true, false]),
        `${cause} ${level}`,
      );
      assert.deepEqual(
        events.map(({ time }) => time),
        stored.flatMap(({ started_at, ended_at }) => [started_at, ended_at]),
      );
    }
  }
});
