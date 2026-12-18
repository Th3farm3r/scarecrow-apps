// Before the test network starts, the bot tells nothing of a chain, even of
// one it can read, such as a rehearsal's. At the start it remembers nothing
// of it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
// @ts-expect-error: the Barn's bench is plain JavaScript.
import { startBarn } from "../../barn/web/test/barn.mjs";
import { CHAIN_FACTS } from "../src/network.ts";
import { NOT_STARTED } from "../src/words.ts";
import { type Bench, startBench, until } from "./bench.ts";

interface TestBarn {
  base: string;
  json: (path: string) => Promise<{
    height: number;
    latest_blocks: { miner: string }[];
    standing: { level: string }[];
  }>;
  tell: (...commands: string[]) => Promise<void>;
  stop: () => Promise<void>;
}

let barn: TestBarn;
let bench: Bench;
let ann: string;

before(async () => {
  barn = await startBarn("steady");
  bench = await startBench({ barn: barn.base, started: false });
  ann = bench.discord.add("Ann");
  await bench.start();
});
after(async () => {
  await bench?.stop();
  await barn?.stop();
});

async function command(name: string, options: Record<string, string> = {}) {
  const token = bench.discord.command(ann, name, options);
  await until(name, () => bench.discord.answers.has(token));
  return bench.discord.answers.get(token) as string;
}

const news = () => bench.discord.in("network-status");

async function look() {
  const before = news().length;
  await bench.bot.lookAtNetwork();
  return news().slice(before);
}

async function restart(started: boolean) {
  await bench.end();
  bench.config.started = started;
  await bench.start();
}

test("before the start, every command about the chain says it hasn't started", async () => {
  const { height, latest_blocks } = await barn.json("/api/status");
  const miner = latest_blocks[0]?.miner as string;
  assert.equal(await command("status"), NOT_STARTED);
  assert.equal(await command("block", { block: String(height) }), NOT_STARTED);
  assert.equal(await command("address", { address: miner }), NOT_STARTED);
  assert.equal(await command("warnings"), NOT_STARTED);
  assert.match(await command("docs", { topic: "reward-lock" }), /reward-lock/);
  assert.match(await command("release"), /There is no release yet/);
});

test("before the start, the model sees no number of the chain", async () => {
  const { height, latest_blocks } = await barn.json("/api/status");
  const miner = latest_blocks[0]?.miner as string;
  const live = await bench.bot.live(`what has ${miner}, and block ${height}?`);
  assert.ok(live.startsWith(NOT_STARTED), live);
  assert.doesNotMatch(live, /Height|Hashrate|Spendable|\*\*Block/);
});

test("before the start, a warning and the midnight summary are not told, and a release is", async () => {
  for (let tries = 0; tries < 400; tries += 1) {
    if ((await barn.json("/api/warnings")).standing.length > 0) break;
    await barn.tell("mine 0 15");
  }
  assert.notEqual((await barn.json("/api/warnings")).standing.length, 0);
  assert.deepEqual(await look(), []);
  await bench.pass(13 * 60 * 60 * 1000);
  assert.deepEqual(await look(), []);
  for (const name of CHAIN_FACTS) assert.equal(bench.store.fact(name), undefined, name);

  const repository = "Th3farm3r/scarecrow";
  bench.releases.set(repository, {
    repository,
    version: "v0.2.0",
    page: "https://github.com/Th3farm3r/scarecrow/releases/tag/v0.2.0",
    checksums: `${"ab".repeat(32)}  scarecrow-0.2.0-linux-x86_64.tar.gz`,
  });
  const before = news().length;
  await bench.bot.lookForReleases();
  assert.equal(news().length, before + 1);
});

test("at the start, nothing of what came before survives", async () => {
  // A bot that ran while a rehearsal's chain was the one it read.
  await restart(true);
  await look();
  assert.notEqual(bench.store.fact("warnings"), undefined);
  bench.store.answered("message", "channel", "Height: 1,234", bench.now());

  await restart(false);
  for (const name of CHAIN_FACTS) assert.equal(bench.store.fact(name), undefined, name);
  bench.store.setFact("warnings", JSON.stringify({ "part alert 1": { stands: true } }));
  bench.store.answered("message", "channel", "Height: 1,234", bench.now());

  await restart(true);
  for (const name of CHAIN_FACTS) assert.equal(bench.store.fact(name), undefined, name);
  assert.equal(bench.store.answerTo("message"), undefined);
  // What stands at the start is not news, and is told of from then on.
  assert.deepEqual(await look(), []);
  assert.notEqual(bench.store.fact("warnings"), undefined);
  assert.notEqual(await command("status"), NOT_STARTED);

  // A later restart keeps what the started bot learned.
  await restart(true);
  assert.notEqual(bench.store.fact("warnings"), undefined);
  assert.deepEqual(await look(), []);
});
