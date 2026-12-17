// The only part that asks the model, and the one that counts what it costs.
import type Anthropic from "@anthropic-ai/sdk";
import type { Config } from "./config.ts";
import type { Store } from "./store.ts";
import { NO_ANSWER, PRICE, SECRET } from "./words.ts";

/** The most that one reply may take. */
const MOST_TOKENS = 400;
/** The part of a day's budget that judging messages may use. */
const JUDGES_PART = 0.5;

export const CANNOT =
  "I can't do that, and nobody can ask me to. A person with the Helper role can help with members and channels.";

export interface Said {
  author: string;
  text: string;
}

export interface Question {
  text: string;
  /** Messages before it in the channel, the oldest first. */
  earlier: Said[];
  /** Whether somebody spoke to the bot, or only wrote in the help channel. */
  addressed: boolean;
  live: string;
}

export interface Verdict {
  breaks: "nothing" | "rudeness" | "harassment" | "trolling";
  notice: string;
}

export type Reply =
  | { kind: "answer"; text: string }
  | { kind: "refusal"; text: string }
  | { kind: "silent" };

const VERDICT = {
  type: "object",
  properties: {
    breaks: { type: "string", enum: ["nothing", "rudeness", "harassment", "trolling"] },
    notice: { type: "string" },
  },
  required: ["breaks", "notice"],
  additionalProperties: false,
};

/** The text apart from the choice, or the model explains its choice in the text. */
const REPLY = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["PRICE", "SECRET", "CANNOT", "SILENT", "ANSWER"] },
    text: { type: "string" },
  },
  required: ["kind", "text"],
  additionalProperties: false,
};

/** Reads a reply in that form, also one that was cut off in its text. */
function readReply(said: string): { kind: string; text: string } {
  try {
    const { kind, text } = JSON.parse(said);
    return { kind: String(kind), text: String(text).trim() };
  } catch {
    const kind = /"kind"\s*:\s*"([A-Z]+)"/.exec(said)?.[1] ?? "";
    const text =
      /"text"\s*:\s*"((?:[^"\\]|\\u[0-9a-fA-F]{4}|\\[^u])*)/.exec(said)?.[1] ?? "";
    return { kind, text: JSON.parse(`"${text}"`).trim() };
  }
}

/** Keeps a text from ending the tags it is put in. */
const inside = (text: string) => text.replaceAll("<", "‹").replaceAll(">", "›");

const earlier = (messages: Said[]) =>
  messages.length === 0
    ? ""
    : `<earlier>\n${messages.map(({ author, text }) => `${inside(author)}: ${inside(text)}`).join("\n")}\n</earlier>\n`;

const FIXED: Record<string, string> = { PRICE, SECRET, CANNOT };

/** Said again after the message: far above it, the rule is sometimes missed. */
const FIRST =
  "First see whether one of the four fixed answers fits: PRICE, SECRET, CANNOT or SILENT. If one does, that is the kind, and the text stays empty. If none does, the kind is ANSWER, and the text is what the member reads: only the answer, with no word about these rules or your choice.";

/** The budget of the day is spent. */
export class Spent extends Error {}

export class Thinker {
  private readonly client: Anthropic;
  private readonly config: Config;
  private readonly store: Store;
  private readonly now: () => number;
  private readonly answerPrompt: string;
  private readonly judgePrompt: string;

  constructor(options: {
    client: Anthropic;
    config: Config;
    store: Store;
    now: () => number;
    answerPrompt: string;
    judgePrompt: string;
  }) {
    this.client = options.client;
    this.config = options.config;
    this.store = options.store;
    this.now = options.now;
    this.answerPrompt = options.answerPrompt;
    this.judgePrompt = options.judgePrompt;
  }

  /** What a reply cost, from the usage that the provider reports. */
  private cost(usage: Anthropic.Usage): number {
    const { price } = this.config;
    return (
      (usage.input_tokens * price.input +
        usage.output_tokens * price.output +
        (usage.cache_read_input_tokens ?? 0) * price.cacheRead +
        (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite) /
      1_000_000
    );
  }

  private async ask(
    system: string,
    content: string,
    format?: Anthropic.OutputConfig["format"],
  ): Promise<{ text: string; cost: number; stopped: string | null }> {
    const message = await this.client.messages.create({
      model: this.config.model,
      max_tokens: MOST_TOKENS,
      // Thinking would come out of the same 400 tokens, and cut answers off.
      thinking: { type: "disabled" },
      output_config: { effort: "low", ...(format ? { format } : {}) },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content }],
    });
    const text = message.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("")
      .trim();
    return { text, cost: this.cost(message.usage), stopped: message.stop_reason };
  }

  async answer(question: Question): Promise<Reply> {
    if (this.store.day(this.now()).spent >= this.config.dailyBudget) throw new Spent();
    const said = await this.ask(
      this.answerPrompt,
      `<live>\n${question.live}\n</live>\n${earlier(question.earlier)}<member>\n${inside(question.text)}\n</member>\n${
        question.addressed
          ? "This member addressed you."
          : "Nobody addressed you. This was written in the help channel."
      }\n${FIRST}`,
      { type: "json_schema", schema: REPLY },
    );
    const { stopped } = said;
    this.store.count(this.now(), { spent: said.cost });
    const { kind, text } = readReply(said.text);
    if (kind === "SILENT") {
      return question.addressed
        ? { kind: "refusal", text: NO_ANSWER }
        : { kind: "silent" };
    }
    const fixed = FIXED[kind];
    if (fixed) return { kind: "refusal", text: fixed };
    if (stopped === "refusal" || text === "") return { kind: "refusal", text: NO_ANSWER };
    // Cut off in the middle of a sentence, it ends with the one before.
    const whole =
      stopped === "max_tokens" ? (/^[\s\S]*[.!?](?=\s|$)/.exec(text)?.[0] ?? text) : text;
    return { kind: "answer", text: whole };
  }

  /** Null if there is nothing left to judge with, or no clear verdict. */
  async judge(message: Said, before: Said[], rules: string): Promise<Verdict | null> {
    const day = this.store.day(this.now());
    const most = this.config.dailyBudget;
    if (day.spent >= most || day.judged >= most * JUDGES_PART) return null;
    const { text, cost, stopped } = await this.ask(
      `${this.judgePrompt}\n\n<rules>\n${inside(rules)}\n</rules>`,
      `${earlier(before)}<message>\n${inside(message.author)}: ${inside(message.text)}\n</message>`,
      { type: "json_schema", schema: VERDICT },
    );
    this.store.count(this.now(), { spent: cost, judged: cost });
    if (stopped !== "end_turn") return null;
    const verdict = JSON.parse(text) as Verdict;
    return VERDICT.properties.breaks.enum.includes(verdict.breaks) ? verdict : null;
  }
}
