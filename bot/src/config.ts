// The bot's settings. None of them is secret: the two keys are in the
// environment, and only `main.ts` reads them.
import { readFileSync } from "node:fs";

export interface Config {
  /** The Discord server it works in. It leaves every other one alone. */
  server: string;
  /** False in the trial week: it only writes down what it would have done. */
  act: boolean;
  /**
   * False until the test network starts. Until then the bot tells nothing of
   * the chain, which is a rehearsal's or nobody's, and forgets what it saw.
   */
  started: boolean;
  /** US dollars a day for thinking, by UTC days. */
  dailyBudget: number;
  /** The channels it needs, by name. */
  channels: {
    status: string;
    help: string;
    chat: string[];
    log: string;
    appeals: string;
    rules: string;
    letter: string;
  };
  roles: { helper: string; newcomer: string };
  barn: { api: string; page: string };
  /** The repositories whose releases it tells of. */
  releases: string[];
  model: string;
  /** US dollars for a million tokens, as the provider lists them. */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export const DEFAULTS: Config = {
  server: "",
  act: false,
  started: false,
  dailyBudget: 1,
  channels: {
    status: "network-status",
    help: "wallet-and-node-help",
    chat: ["general", "off-topic"],
    log: "mod-log",
    appeals: "appeals",
    rules: "rules",
    letter: "weekly-letter",
  },
  roles: { helper: "Helper", newcomer: "Newcomer" },
  barn: { api: "http://127.0.0.1:28300", page: "https://barn.donotbuystraw.com" },
  releases: ["Th3farm3r/scarecrow", "Th3farm3r/scarecrow-apps"],
  model: "claude-haiku-5-5",
  price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/** Puts the settings of a file over the defaults, and refuses what it does not know. */
export function settings(given: object, defaults: object = DEFAULTS, at = ""): Config {
  const result: Record<string, unknown> = { ...defaults };
  for (const [name, value] of Object.entries(given)) {
    const before = (defaults as Record<string, unknown>)[name];
    if (before === undefined) throw new Error(`unknown setting: ${at}${name}`);
    const kind = (of: unknown) => (Array.isArray(of) ? "list" : typeof of);
    if (kind(value) !== kind(before)) {
      throw new Error(`the setting ${at}${name} must be a ${kind(before)}`);
    }
    result[name] =
      kind(before) === "object"
        ? settings(value as object, before as object, `${at}${name}.`)
        : value;
  }
  return result as unknown as Config;
}

export function readConfig(path: string): Config {
  const config = settings(JSON.parse(readFileSync(path, "utf8")));
  if (!/^\d{17,20}$/.test(config.server)) {
    throw new Error("the setting server must be the ID of the Discord server");
  }
  if (!(config.dailyBudget >= 0)) throw new Error("dailyBudget must be 0 or more");
  return config;
}
