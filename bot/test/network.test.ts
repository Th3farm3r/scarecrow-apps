// The commands and the network's news, with a Barn of real nodes on this
// machine.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
// @ts-expect-error: the Barn's bench is plain JavaScript.
import { startBarn } from "../../barn/web/test/barn.mjs";
import { type Bench, MINUTE, startBench, until } from "./bench.ts";

const HOUR = 60 * MINUTE;

interface TestBarn {
  base: string;
  json: (path: string) => Promise<{
    height: number;
    latest_blocks: { id: string; miner: string }[];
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
  bench = await startBench({ barn: barn.base });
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

/** What is new in the channel after one look. */
async function look() {
  const before = news().length;
  await bench.bot.lookAtNetwork();
  return news().slice(before);
}

async function mineUntil(level: string | null) {
  for (let tries = 0; tries < 400; tries += 1) {
    const { standing } = await barn.json("/api/warnings");
    if (level ? standing.some((one) => one.level === level) : standing.length === 0)
      return;
    await barn.tell(`mine ${level ? 0 : "all"} 15`);
  }
  throw new Error(`it never came to ${level}`);
}

test("every command, against the Barn", async () => {
  const now = await barn.json("/api/status");
  const height = now.height.toLocaleString("en-US");
  const status = await command("status");
  assert.ok(status.includes(`Height: ${height}`), status);
  assert.match(status, /Hashrate: [\d.]+ [kMG]?H\/s\nDifficulty: [\d,]+ for a block/);
  assert.match(status, /Miners in the last day: 8\nNo hashrate warning stands\./);

  const [newest] = now.latest_blocks;
  const byHeight = await command("block", { block: height });
  assert.match(byHeight, /Paid: [\d.]+ straw, and 0 straw in fees, to 8 miners/);
  assert.equal(await command("block", { block: newest?.id as string }), byHeight);
  assert.match(await command("block", { block: "99999999" }), /knows nothing/);

  const held = await command("address", { address: newest?.miner as string });
  assert.match(held, /Spendable: [\d.,]+ straw\nLocked: [\d.,]+ straw\nNext unlock: /);
  assert.match(held, /Part of the payout window: 12\.\d%/);
  assert.match(await command("address", { address: "tscrw1nope" }), /knows nothing/);

  assert.match(await command("warnings"), /^No hashrate warning stands\./);
  assert.equal(
    await command("docs", { topic: "reward-lock" }),
    "The 7-day reward lock: https://donotbuystraw.com/docs/reward-lock",
  );
  assert.match(await command("release"), /There is no release yet/);
  assert.equal(bench.model.asked.length, 0, "no command costs thinking");
});

test("a question brings the Barn's numbers with it", async () => {
  const now = await barn.json("/api/status");
  const { miner } = now.latest_blocks[0] as { miner: string };
  const live = await bench.bot.live(`what has ${miner} and who found block 120?`);
  assert.ok(live.includes(`Height: ${now.height.toLocaleString("en-US")}`));
  assert.match(live, /Spendable: [\d.,]+ straw/);
  assert.match(live, /\*\*Block 120\*\*/);
});

test("what was there before the bot is no news", async () => {
  assert.deepEqual(await look(), []);
  assert.deepEqual(await look(), []);
});

test("each warning is told once when raised, across a restart, and once when cleared", async () => {
  await mineUntil("notice");
  const [raised, ...more] = await look();
  assert.match(
    raised as string,
    /^Hashrate notice: one address has 2[5-9]\.\d% of the payout/,
  );
  assert.match(raised as string, /could rewrite recent blocks/);
  assert.deepEqual(more, []);
  await bench.end();
  // It is raised further while the bot is away.
  await mineUntil("warning");
  await bench.start();
  assert.match((await look()).join("\n"), /^Hashrate warning: one address has 4\d\.\d%/);
  assert.deepEqual(await look(), []);
  assert.match(await command("warnings"), /^Hashrate warning: one address has 4\d\.\d%/);
  await mineUntil(null);
  const cleared = (await look()).join("\n");
  assert.match(cleared, /Hashrate warning cleared\. At its highest, one address had 4\d/);
  assert.match(cleared, /Hashrate notice cleared/);
  assert.match(await command("warnings"), /Before that:\n.*UTC to .*UTC: /);
});

test("a deep reorganization is told, and every 1,000th block", async () => {
  await barn.tell("split", "blocks 0 5", "lose 7", "heal");
  const told = await look();
  assert.match(
    told.join("\n"),
    /The chain was reorganized: 5 blocks after height [\d,]+ were replaced/,
  );
  const { height } = await barn.json("/api/status");
  const round = (Math.floor(height / 1000) + 1) * 1000;
  await barn.tell(`blocks 1 ${round - height - 1}`);
  assert.ok(!(await look()).some((one) => one.startsWith("Block ")));
  await barn.tell("blocks 1 2");
  const block = (await look()).filter((one) => one.startsWith("Block "));
  assert.equal(block.length, 1);
  assert.ok(
    block[0]?.startsWith(`Block ${round.toLocaleString("en-US")} is in. It paid `),
  );
});

test("a release is told once, by its links alone", async () => {
  const repository = "Th3farm3r/scarecrow";
  const page = "https://github.com/Th3farm3r/scarecrow/releases/tag/v0.2.0";
  bench.releases.set(repository, { repository, version: "v0.2.0", page });
  const before = news().length;
  await bench.bot.lookForReleases();
  await bench.bot.lookForReleases();
  const told = news().slice(before);
  assert.equal(told.length, 1);
  assert.ok(told[0]?.startsWith(`New release of ${repository}: v0.2.0`));
  // The bot checks no signature, so it vouches for no checksum: the page
  // that lists them, and the page that says how to check them.
  for (const answer of [told[0] as string, await command("release")]) {
    assert.ok(
      answer.includes(page) && answer.includes("https://donotbuystraw.com/docs/download"),
    );
    assert.doesNotMatch(answer, /[0-9a-f]{64} {2}/);
    assert.doesNotMatch(answer, /```/);
  }
});

test("a summary at midnight, once", async () => {
  await look();
  await bench.pass(11 * HOUR + 59 * MINUTE);
  assert.deepEqual(await look(), []);
  await bench.pass(MINUTE);
  const summary = (await look()).join("\n");
  assert.match(
    summary,
    /^\*\*The network on 2026-12-16\*\*\nBlocks: [\d,]+, up to height/,
  );
  assert.match(summary, /Miners: \d addresses[\s\S]*Straw so far: [\d,.]+ straw/);
  assert.deepEqual(await look(), []);
});

test("without the Barn, a command says so, and nothing false is told", async () => {
  await barn.stop();
  assert.match(await command("status"), /The Barn does not answer right now/);
  assert.deepEqual(await look(), []);
  assert.match(await bench.bot.live("height?"), /there is no live data/);
});
