import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULTS } from "../src/config.ts";
import { TOUR, welcome } from "../src/welcome.ts";
import { pause, startBench, until } from "./bench.ts";
import type { Discord } from "./discord.ts";

const FILE = readFileSync(new URL("../welcome.md", import.meta.url), "utf8");
/** Only whoever asked sees it. */
const EPHEMERAL = 64;
const SEND = 1n << 11n;
const PIN = 1n << 51n;

/** What the file says to a member, with the channels of the test's server. */
function expected(discord: Discord, name: string) {
  let text = FILE.trim().replace("{name}", name);
  for (const channel of ["rules", "wallet-and-node-help", "network-status"]) {
    assert.ok(text.includes(`#${channel}`));
    text = text.replaceAll(`#${channel}`, `<#${discord.channel(channel)}>`);
  }
  return text;
}

const tours = (discord: Discord) =>
  [...discord.messages.values()].filter(({ components }) =>
    JSON.stringify(components ?? []).includes(`"custom_id":"${TOUR}"`),
  );

/** Nobody got a private message: the bot opened no channel to anyone. */
const writesInPrivate = (discord: Discord) =>
  discord.changes.filter((change) => change.includes("/users/"));

test("/start and the button show the tour to whoever asks, and to nobody else", async () => {
  const bench = await startBench({ tour: true, permissions: PIN });
  try {
    const { discord, model } = bench;
    const ann = discord.add("Ann");
    // Somebody whom raid mode holds: they can read and not write.
    const newcomer = discord.add("Ben_the_*new*", "Newcomer");
    await bench.start();
    const [tour] = tours(discord);
    assert.ok(tour);
    const sent = discord.sent.length;

    const asked = [
      { key: discord.command(ann, "start"), name: "Ann" },
      { key: discord.press(ann, tour.id, TOUR), name: "Ann" },
      { key: discord.command(newcomer, "start"), name: "Ben\\_the\\_\\*new\\*" },
    ];
    for (const { key, name } of asked) {
      await until("the tour", () => discord.replies.has(key));
      const reply = discord.replies.get(key);
      assert.equal(reply?.content, expected(discord, name));
      assert.equal(reply?.flags, EPHEMERAL);
    }
    await pause();
    assert.equal(discord.sent.length, sent, "nothing went into a channel");
    assert.equal(model.asked.length, 0, "and the model was not asked");
    assert.deepEqual(writesInPrivate(discord), []);
  } finally {
    await bench.stop();
  }
});

test("another button is none of its business", async () => {
  const bench = await startBench({ tour: true });
  try {
    const { discord } = bench;
    await bench.start();
    const key = discord.press(discord.quietHelper, tours(discord)[0]?.id ?? "", "other");
    await pause();
    assert.equal(discord.replies.has(key), false);
  } finally {
    await bench.stop();
  }
});

test("the button is posted and pinned once, whatever happens to the bot", async () => {
  const bench = await startBench({ tour: true, permissions: PIN });
  try {
    const { discord } = bench;
    await bench.start();
    const [tour] = tours(discord);
    assert.equal(tour?.channel, discord.channel("rules"));
    assert.deepEqual(discord.pinned, [tour?.id]);
    assert.equal(bench.store.fact("tour"), tour?.id);
    assert.deepEqual(discord.in("mod-log"), []);

    await bench.end();
    await bench.start();
    assert.equal(tours(discord).length, 1);

    // It lost its memory: the message is found again.
    bench.store.dropFact("tour");
    await bench.end();
    await bench.start();
    assert.equal(tours(discord).length, 1);
    assert.equal(bench.store.fact("tour"), tour?.id);

    // Somebody took it away. It stays away.
    discord.messages.delete(tour?.id ?? "");
    await bench.end();
    await bench.start();
    assert.equal(tours(discord).length, 0);
  } finally {
    await bench.stop();
  }
});

test("what the bot may not do it says once, and /start works all the same", async () => {
  const bench = await startBench({ tour: true });
  try {
    const { discord } = bench;
    discord.denied.set("rules", SEND);
    const ann = discord.add("Ann");
    await bench.start();
    await bench.end();
    await bench.start();
    assert.equal(tours(discord).length, 0);
    const said = () => discord.in("mod-log");
    assert.equal(said().length, 1);
    assert.match(said()[0] ?? "", /I may not write in #rules.*"Send Messages"/);
    const key = discord.command(ann, "start");
    await until("the tour", () => discord.replies.has(key));

    // Now it may write there, and still not pin.
    discord.denied.delete("rules");
    await bench.end();
    await bench.start();
    assert.equal(tours(discord).length, 1);
    assert.deepEqual(discord.pinned, []);
    assert.equal(said().length, 2);
    assert.match(said()[1] ?? "", /I may not pin it: please pin it yourself/);
    await bench.end();
    await bench.start();
    assert.equal(said().length, 2);
  } finally {
    await bench.stop();
  }
});

test("the tour fits in a message, and names only channels there are", () => {
  // The longest IDs, and the longest name, each letter of which is escaped.
  const { status, help, rules } = DEFAULTS.channels;
  const channels = new Map([status, help, rules].map((name) => [name, "9".repeat(20)]));
  const text = welcome(FILE, "*".repeat(32), channels);
  assert.ok(text.length <= 2000, `${text.length} letters`);
  assert.doesNotMatch(text, /#[a-z]/, "every channel became a mention");
  assert.doesNotMatch(text, /[{}]/);
});

test("a name can't bring a channel or another name into the text", () => {
  const channels = new Map([["rules", "1"]]);
  assert.equal(
    welcome("Hi {name}, see #rules", "#rules {name} $&", channels),
    "Hi #rules {name} $&, see <#1>",
  );
  assert.equal(welcome("#other", "Ann", channels), "#other");
});
