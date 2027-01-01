// Starts the bot on a Discord, a model and a Barn of the test's own.
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { Barn } from "../src/barn.ts";
import { Bot } from "../src/bot.ts";
import { type Config, DEFAULTS } from "../src/config.ts";
import { readTopics } from "../src/knowledge.ts";
import type { Release } from "../src/releases.ts";
import { Patterns } from "../src/rules.ts";
import { Store } from "../src/store.ts";
import { Thinker } from "../src/thinker.ts";
import { Discord, SERVER } from "./discord.ts";

export const MINUTE = 60_000;
export const root = fileURLToPath(new URL("../..", import.meta.url));

export async function until(what: string, done: () => unknown, seconds = 10) {
  const end = Date.now() + seconds * 1000;
  while (!(await done())) {
    if (Date.now() > end) throw new Error(`timed out waiting: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Time for something that must not happen. */
export const pause = (time = 150) => new Promise((resolve) => setTimeout(resolve, time));

export interface Asked {
  system: string;
  content: string;
  judges: boolean;
  body: Record<string, unknown>;
}

/** Plays the model: a test says what it answers. */
export class Model {
  readonly asked: Asked[] = [];
  /** The addresses that the bot's questions came from. */
  readonly from = new Set<string>();
  answer: (asked: Asked) => string = () => "Yes. Run `scarecrowd --mine`.";
  /** What it says to a question, letter by letter. A bare word is a fixed answer. */
  raw: (asked: Asked) => string = (asked) => {
    const text = this.answer(asked);
    return /^[A-Z]+$/.test(text)
      ? JSON.stringify({ kind: text, text: "" })
      : JSON.stringify({ kind: "ANSWER", text });
  };
  stopped = "end_turn";
  verdict: (asked: Asked) => { breaks: string; notice: string } = () => ({
    breaks: "nothing",
    notice: "",
  });
  usage = { input_tokens: 1000, output_tokens: 100 };
  broken = false;
  base = "";
  stop = async () => {};

  async start(host = "127.0.0.1") {
    const server = createServer(async (request, response) => {
      this.from.add(request.socket.remoteAddress ?? "");
      let text = "";
      for await (const part of request) text += part;
      const body = JSON.parse(text);
      const asked = {
        system: body.system[0].text,
        content: body.messages[0].content,
        judges: "breaks" in body.output_config.format.schema.properties,
        body,
      };
      this.asked.push(asked);
      response.writeHead(this.broken ? 400 : 200, { "content-type": "application/json" });
      if (this.broken) {
        const error = { type: "invalid_request_error", message: "broken" };
        response.end(JSON.stringify({ type: "error", error }));
        return;
      }
      const said = asked.judges ? JSON.stringify(this.verdict(asked)) : this.raw(asked);
      response.end(
        JSON.stringify({
          id: "msg",
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: said }],
          stop_reason: asked.judges ? "end_turn" : this.stopped,
          stop_sequence: null,
          usage: this.usage,
        }),
      );
    });
    server.listen(0, host);
    await once(server, "listening");
    this.base = `http://${host}:${(server.address() as AddressInfo).port}`;
    this.stop = async () => {
      server.closeAllConnections();
      server.close();
    };
  }

  get questions() {
    return this.asked.filter(({ judges }) => !judges);
  }
}

export interface Options {
  act?: boolean;
  dailyBudget?: number;
  barn?: string;
  permissions?: bigint;
  start?: number;
  /** Whether the test network has started. It has, unless a test says not. */
  started?: boolean;
  /** Where the test's Discord and model listen. */
  host?: string;
  /** Whether the button of the tour is still to be posted. Others have it. */
  tour?: boolean;
}

/** 2026-12-16, a Wednesday, at noon. */
export const NOON = Date.parse("2026-12-16T12:00:00Z");

export async function startBench(options: Options = {}) {
  const folder = mkdtempSync(join(tmpdir(), "scarecrow-bot-"));
  const patterns = join(folder, "scam-patterns.txt");
  cpSync(join(root, "bot/scam-patterns.txt"), patterns);
  const insults = join(folder, "insults.txt");
  cpSync(join(root, "bot/insults.txt"), insults);
  const discord = new Discord(options.permissions);
  await discord.start(options.host);
  const model = new Model();
  await model.start(options.host);
  const clock = { time: options.start ?? NOON };
  const now = () => clock.time;
  const config: Config = {
    ...DEFAULTS,
    server: SERVER,
    act: options.act ?? true,
    started: options.started ?? true,
    dailyBudget: options.dailyBudget ?? 1,
    // Nothing listens there unless a test says so.
    barn: { ...DEFAULTS.barn, api: options.barn ?? "http://127.0.0.1:9" },
  };
  const releases = new Map<string, Release>();
  /** The lines of each day's letter. An error is GitHub being away. */
  const lines = new Map<string, string | Error>();
  const topics = readTopics(root);
  let store: Store;
  let bot: Bot;
  const start = async () => {
    store = new Store(join(folder, "bot.db"));
    if (!options.tour) store.setFact("tour", "there");
    bot = new Bot({
      config,
      store,
      barn: new Barn(config.barn.api),
      thinker: new Thinker({
        client: new Anthropic({ apiKey: "none", baseURL: model.base, maxRetries: 0 }),
        config,
        store,
        now,
        answerPrompt: "THE ANSWER PROMPT",
        judgePrompt: "THE JUDGE PROMPT",
      }),
      patterns: new Patterns(patterns),
      insults: new Patterns(insults),
      topics,
      welcome: readFileSync(join(root, "bot/welcome.md"), "utf8"),
      newestRelease: async (repository) => releases.get(repository) ?? null,
      lines: async (day) => {
        const found = lines.get(day) ?? null;
        if (found instanceof Error) throw found;
        return found;
      },
      reports: join(folder, "reports"),
      now,
      discord: discord.base,
      timers: false,
    });
    await bot.start("token");
  };
  const end = async () => {
    await bot.stop();
    store.close();
  };
  return {
    folder,
    patterns,
    discord,
    model,
    config,
    releases,
    lines,
    start,
    end,
    get bot() {
      return bot;
    },
    get store() {
      return store;
    },
    now,
    /** Lets time pass while the bot is away. */
    skip(time: number) {
      clock.time += time;
    },
    /** Lets time pass, and does what the bot does every few seconds. */
    async pass(time: number) {
      clock.time += time;
      await bot.tick();
    },
    async stop() {
      await end().catch(() => null);
      await model.stop();
      await discord.stop();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

export type Bench = Awaited<ReturnType<typeof startBench>>;
