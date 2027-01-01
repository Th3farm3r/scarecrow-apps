// Starts the bot. The two keys come from the environment and go nowhere else.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { Barn } from "./barn.ts";
import { Bot } from "./bot.ts";
import { readConfig } from "./config.ts";
import { knowledge, readTopics } from "./knowledge.ts";
import { linesOn } from "./letter.ts";
import { newestRelease } from "./releases.ts";
import { Patterns } from "./rules.ts";
import { bindSource, sourceAddress, sourceProblem } from "./source.ts";
import { Store } from "./store.ts";
import { Thinker } from "./thinker.ts";

const own = (path: string) => fileURLToPath(new URL(path, import.meta.url));

function needed(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// Before anything can connect: the project's address, or nothing (Q92).
async function fromOwnAddress() {
  const address = sourceAddress(process.env);
  if (!address) return;
  const stop = async () => {
    const problem = await sourceProblem(address);
    if (!problem) return;
    console.error(problem);
    process.exit(1);
  };
  await stop();
  bindSource(address);
  setInterval(stop, 60_000).unref();
}
try {
  await fromOwnAddress();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const token = needed("DISCORD_TOKEN");
const key = needed("ANTHROPIC_API_KEY");
const state = process.env.BOT_STATE ?? "state";
const config = readConfig(process.env.BOT_CONFIG ?? "config.json");
const root = own("../..");

const topics = readTopics(root);
const store = new Store(join(state, "bot.db"));
const now = Date.now;
const bot = new Bot({
  config,
  store,
  barn: new Barn(config.barn.api),
  thinker: new Thinker({
    client: new Anthropic({ apiKey: key, timeout: 30_000, maxRetries: 1 }),
    config,
    store,
    now,
    answerPrompt: `${readFileSync(own("../prompts/answer.md"), "utf8")}\n${knowledge(root, topics)}`,
    judgePrompt: readFileSync(own("../prompts/judge.md"), "utf8"),
  }),
  patterns: new Patterns(process.env.BOT_PATTERNS ?? own("../scam-patterns.txt")),
  insults: new Patterns(process.env.BOT_INSULTS ?? own("../insults.txt")),
  topics,
  welcome: readFileSync(own("../welcome.md"), "utf8"),
  newestRelease: (repository) => newestRelease("https://api.github.com", repository),
  lines: (day) => linesOn("https://raw.githubusercontent.com", day),
  reports: join(state, "reports"),
  now,
});

const stop = () => {
  bot.stop().finally(() => {
    store.close();
    process.exit(0);
  });
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

bot.start(token).catch((error) => {
  console.error(String(error));
  process.exit(1);
});
