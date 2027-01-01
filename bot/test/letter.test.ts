// The weekly letter: its day, its hour, its lines and its numbers.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { linesOn, MOST_LINES } from "../src/letter.ts";
import { ownLinksOnly } from "../src/links.ts";
import { type Bench, MINUTE, root, startBench } from "./bench.ts";

const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Monday. */
const MONDAY = Date.parse("2027-01-04T00:00:00Z");
const GENESIS = Date.parse("2026-12-24T16:39:00Z") / 1000;

/** A Barn whose chain has a block every 125 seconds up to now. */
const barn = { now: MONDAY, away: false, base: "", stop: () => {} };
const height = () => Math.floor((barn.now / 1000 - GENESIS) / 125);

before(async () => {
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    const answer = () => {
      if (path === "/api/status")
        return {
          height: height(),
          hashrate: 2853,
          miners_last_day: 4,
          issued: "802648886054",
          warning: null,
        };
      if (path === "/api/warnings") {
        const at = (days: number, level: string) => ({
          cause: "part",
          level,
          peak: 0.5,
          started_at: barn.now / 1000 - days * 86_400,
          ended_at: null,
        });
        const gone = (days: number, depth: number) => ({
          time: barn.now / 1000 - days * 86_400,
          depth,
        });
        return {
          history: [at(1, "warning"), at(2, "alert"), at(3, "notice"), at(8, "alert")],
          reorganizations: [gone(1, 2), gone(2, 5), gone(9, 6)],
        };
      }
      const number = Number(path.replace("/api/block/", ""));
      if (number > height()) return null;
      return { height: number, timestamp: GENESIS + number * 125 };
    };
    const found = barn.away ? undefined : answer();
    response.statusCode = found ? 200 : found === null ? 404 : 503;
    response.end(JSON.stringify(found ?? {}));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  barn.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  barn.stop = () => server.close();
});
after(() => barn.stop());

async function withBench(
  work: (bench: Bench, go: (to: number) => Promise<string[]>) => Promise<void>,
  options: { started?: boolean } = {},
) {
  const bench = await startBench({ barn: barn.base, start: MONDAY - DAY, ...options });
  barn.now = bench.now();
  barn.away = false;
  await bench.start();
  /** Moves the time on, and says what one look posts then. */
  const go = async (to: number) => {
    bench.skip(to - bench.now());
    barn.now = bench.now();
    const letters = () => bench.discord.in("weekly-letter");
    const before = letters().length;
    await bench.bot.lookAtLetter();
    return letters().slice(before);
  };
  try {
    await work(bench, go);
  } finally {
    await bench.stop();
  }
}

test("the letter goes out on Monday at 17:00, once, with its lines and the week's numbers", () =>
  withBench(async (bench, go) => {
    bench.lines.set("2027-01-04", "A new version is out.\n\n- It is faster.");
    assert.deepEqual(await go(MONDAY - 5 * HOUR), [], "not on a Sunday");
    assert.deepEqual(await go(MONDAY + 17 * HOUR - MINUTE), [], "not before 17:00");
    const time = MONDAY + 17 * HOUR;
    const letters = await go(time);
    // Blocks 2,775 to 7,613 are not older than seven days.
    const numbers = [
      "**The network this week**",
      "Blocks: 4,839, up to height 7,613",
      "Time between blocks: 125 seconds on average",
      "Hashrate now: 2.9 kH/s",
      "Miners in the last day: 4 addresses",
      "Straw so far: 8,026.48886054 straw",
      "Hashrate warnings: 2",
      "Reorganizations deeper than 3 blocks: 1",
      "More: https://barn.donotbuystraw.com",
    ];
    assert.deepEqual(letters, [
      [
        "**The week on the farm, 28 December to 4 January**",
        "A new version is out.\n\n- It is faster.",
        numbers.join("\n"),
      ].join("\n\n"),
    ]);
    assert.deepEqual(await go(time + 10 * MINUTE), [], "once");
    await bench.end();
    await bench.start();
    assert.deepEqual(await go(time + HOUR), [], "nor after a restart");
    assert.deepEqual(await go(time + DAY), [], "nor on Tuesday");
    assert.equal((await go(time + 7 * DAY)).length, 1, "and again in a week");
  }));

test("without a file there are the numbers alone", () =>
  withBench(async (_, go) => {
    const [letter] = await go(MONDAY + 18 * HOUR);
    assert.match(
      letter as string,
      /4 January\*\*\n\n\*\*The network this week\*\*\nBlocks/,
    );
  }));

test("it waits for GitHub and for the Barn, for GitHub three hours at most", () =>
  withBench(async (bench, go) => {
    bench.lines.set("2027-01-04", new Error("GitHub is away"));
    assert.deepEqual(await go(MONDAY + 17 * HOUR), []);
    barn.away = true;
    assert.deepEqual(await go(MONDAY + 20 * HOUR), []);
    barn.away = false;
    assert.equal((await go(MONDAY + 20 * HOUR + MINUTE)).length, 1);
  }));

test("its lines link only to the project, and leave room for the numbers", () =>
  withBench(async (bench, go) => {
    const long = "A sentence of the letter that goes on. ".repeat(100);
    bench.lines.set("2027-01-04", `See https://example.com/x for more. ${long}`);
    const [letter = ""] = await go(MONDAY + 17 * HOUR);
    assert.match(letter, /See \(link removed\) for more\./);
    assert.ok(letter.length <= 2000, `${letter.length}`);
    assert.match(letter, /More: https:\/\/barn\.donotbuystraw\.com$/);
  }));

test("before the start there is no letter", () =>
  withBench(
    async (_, go) => {
      assert.deepEqual(await go(MONDAY + 17 * HOUR), []);
    },
    { started: false },
  ));

test("without its channel the bot says so and does the rest", async () => {
  const bench = await startBench({ barn: barn.base, start: MONDAY + 17 * HOUR });
  bench.discord.channels.delete("weekly-letter");
  try {
    await bench.start();
    assert.deepEqual(bench.discord.in("mod-log"), [
      "I post no weekly letter: there is no text channel #weekly-letter.",
    ]);
    await bench.bot.lookAtLetter();
  } finally {
    await bench.stop();
  }
});

test("the lines come from the day's file in the repository", async () => {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? "");
    response.statusCode = request.url?.endsWith("2027-01-04.md")
      ? 200
      : request.url?.endsWith("2027-01-11.md")
        ? 404
        : 500;
    response.end("  The lines.\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal(await linesOn(base, "2027-01-04"), "The lines.");
    assert.equal(await linesOn(base, "2027-01-11"), null);
    await assert.rejects(linesOn(base, "2027-01-18"), /answers 500/);
    assert.equal(asked[0], "/Th3farm3r/scarecrow-apps/main/bot/letters/2027-01-04.md");
  } finally {
    server.close();
  }
});

test("every file of lines is for a Monday, fits, and links only to the project", () => {
  const folder = join(root, "bot/letters");
  for (const name of readdirSync(folder)) {
    if (name === "README.md") continue;
    const day = name.match(/^(\d{4}-\d\d-\d\d)\.md$/)?.[1];
    assert.ok(day, `${name} is no day`);
    assert.equal(new Date(`${day}T00:00:00Z`).getUTCDay(), 1, `${name} is no Monday`);
    const text = readFileSync(join(folder, name), "utf8").trim();
    assert.ok(text.length > 0 && text.length <= MOST_LINES, `${name}: ${text.length}`);
    assert.equal(ownLinksOnly(text), text, name);
  }
});
