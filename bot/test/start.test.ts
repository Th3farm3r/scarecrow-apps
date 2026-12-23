import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, settings } from "../src/config.ts";
import { pause, startBench } from "./bench.ts";
import { OWNER } from "./discord.ts";

test("it starts, offers its commands, and only in the server", async () => {
  const bench = await startBench();
  try {
    await bench.start();
    assert.deepEqual(
      bench.discord.commands.map(({ name }) => name),
      ["start", "status", "block", "address", "warnings", "docs", "release", "undo"],
    );
    for (const command of bench.discord.commands) {
      assert.deepEqual((command as { contexts?: number[] }).contexts, [0]);
    }
    const token = bench.discord.command(OWNER, "docs", { topic: "mine" });
    for (let n = 0; n < 100 && !bench.discord.answers.has(token); n += 1) await pause(10);
    assert.equal(
      bench.discord.answers.get(token),
      "Mine: https://donotbuystraw.com/docs/mine",
    );
  } finally {
    await bench.stop();
  }
});

test("it refuses to start with more permissions than it may have", async () => {
  for (const [name, bit] of [
    ["BanMembers", 2n],
    ["Administrator", 3n],
    ["ManageChannels", 4n],
    ["ManageGuild", 5n],
  ] as const) {
    const bench = await startBench({ permissions: 1n << bit });
    try {
      await assert.rejects(bench.start(), new RegExp(`must not have.*${name}`));
    } finally {
      await bench.stop();
    }
  }
});

test("it says which channel, role or setting is missing", async () => {
  const bench = await startBench();
  bench.discord.channels.delete("mod-log");
  bench.discord.roles.delete("Newcomer");
  try {
    await assert.rejects(bench.start(), /#mod-log, the role Newcomer/);
  } finally {
    await bench.stop();
  }
  assert.throws(() => settings({ ban: true }), /unknown setting: ban/);
  assert.throws(
    () => settings({ roles: { helper: 1 } }),
    /roles.helper must be a string/,
  );
  assert.equal(settings({ act: true }).act, true);
  assert.equal(DEFAULTS.act, false, "the trial is the default");
});

test("it says so when nobody has the role that hears its alerts", async () => {
  for (const somebody of [true, false]) {
    const bench = await startBench();
    if (!somebody) bench.discord.members.delete(bench.discord.quietHelper);
    try {
      await bench.start();
      const said = bench.discord.in("mod-log");
      assert.equal(
        said.some((text) => text.includes("no person has the role Helper")),
        !somebody,
      );
    } finally {
      await bench.stop();
    }
  }
});

test("it says so when its alerts would notify nobody, and runs on", async () => {
  for (const mentionable of [true, false]) {
    const bench = await startBench();
    bench.discord.helperMentionable = mentionable;
    try {
      await bench.start();
      const said = bench.discord.in("mod-log");
      assert.equal(
        said.some((text) => text.startsWith("My alerts notify nobody: the role Helper")),
        !mentionable,
      );
    } finally {
      await bench.stop();
    }
  }
});
