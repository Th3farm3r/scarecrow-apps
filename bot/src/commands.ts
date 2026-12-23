// What the slash commands answer. The Barn and the documentation know it all,
// and the model is never asked.
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import { Away, type Barn } from "./barn.ts";
import type { Topic } from "./knowledge.ts";
import type { Release } from "./releases.ts";
import {
  BARN_AWAY,
  count,
  fit,
  hashrate,
  NOT_FOUND,
  NOT_STARTED,
  percent,
  quietWords,
  RELEASE_KEY,
  shorten,
  straw,
  warningWords,
  when,
} from "./words.ts";

export const commandList = (topics: Topic[]) => {
  const text = (name: string, description: string) => ({
    name,
    description,
    type: ApplicationCommandOptionType.String as const,
    required: true,
    max_length: 100,
  });
  const contexts = [InteractionContextType.Guild];
  return [
    { name: "start", description: "A short tour, which only you see", contexts },
    { name: "status", description: "The test network now", contexts },
    {
      name: "block",
      description: "A block",
      contexts,
      options: [text("block", "Its height or its ID")],
    },
    {
      name: "address",
      description: "What an address holds",
      contexts,
      options: [text("address", "The address, which starts with tscrw1")],
    },
    { name: "warnings", description: "The hashrate warnings", contexts },
    {
      name: "docs",
      description: "A page of the documentation",
      contexts,
      options: [
        {
          ...text("topic", "What it is about"),
          max_length: undefined,
          choices: topics.map(({ name, title }) => ({ name: title, value: name })),
        },
      ],
    },
    {
      name: "release",
      description: "The newest release's page, and how to check it",
      contexts,
    },
    {
      name: "undo",
      description: "For Helpers: undo something the bot did",
      contexts,
      options: [
        {
          name: "id",
          description: "The number in the log",
          type: ApplicationCommandOptionType.Integer as const,
          required: true,
          min_value: 1,
        },
      ],
    },
  ];
};

export class Commands {
  private readonly barn: Barn;
  private readonly page: string;
  private readonly topics: Topic[];
  private readonly releases: () => (Release | null)[];
  /** Until the test network starts, the chain is nobody's business. */
  private readonly started: boolean;

  constructor(options: {
    barn: Barn;
    page: string;
    topics: Topic[];
    releases: () => (Release | null)[];
    started: boolean;
  }) {
    this.started = options.started;
    this.barn = options.barn;
    this.page = options.page;
    this.topics = options.topics;
    this.releases = options.releases;
  }

  async answer(name: string, option: string): Promise<string> {
    const ofTheChain = ["status", "block", "address", "warnings"];
    if (!this.started && ofTheChain.includes(name)) return NOT_STARTED;
    try {
      switch (name) {
        case "status":
          return await this.status();
        case "block":
          return await this.block(option);
        case "address":
          return await this.address(option);
        case "warnings":
          return await this.warnings();
        case "docs":
          return this.docs(option);
        case "release":
          return this.release();
        default:
          return "I don't know that command.";
      }
    } catch (error) {
      if (error instanceof Away) return BARN_AWAY;
      throw error;
    }
  }

  async status(): Promise<string> {
    const now = await this.barn.status();
    const { warning } = now;
    return [
      "**Test network**",
      `Height: ${count(now.height)}`,
      `Hashrate: ${hashrate(now.hashrate)}`,
      `Difficulty: ${count(Number(now.block_difficulty ?? 0))} for a block, ${count(Number(now.share_difficulty ?? 0))} for a share`,
      `Miners in the last day: ${count(now.miners_last_day)}`,
      ...(warning
        ? [warningWords({ ...warning, value: warning.value ?? warning.peak })]
        : quietWords(now.not_measured)),
      this.page,
    ].join("\n");
  }

  async block(reference: string): Promise<string> {
    const block = await this.barn.block(reference.trim().replace(/,/g, ""));
    if (!block) return NOT_FOUND;
    return [
      `**Block ${count(block.height)}**`,
      `Found: ${when(block.timestamp)}, by ${shorten(block.miner)}`,
      `Paid: ${straw(block.reward)}, and ${straw(block.fees)} in fees, to ${block.payouts.length} miners and the treasury`,
      `Transfers: ${count(block.transactions.length)}`,
      `Confirmations: ${count(block.confirmations)}`,
      `${this.page}/block/${block.height}`,
    ].join("\n");
  }

  async address(text: string): Promise<string> {
    const found = await this.barn.address(text.trim());
    if (!found) return NOT_FOUND;
    const { address, balance, locked, window } = found;
    if (balance === null || locked === null) return BARN_AWAY;
    const sum = locked.reduce((all, { amount }) => all + BigInt(amount), 0n);
    const [next] = locked.toSorted((a, b) => a.unlocks_at_height - b.unlocks_at_height);
    return [
      `**${shorten(address)}**, on the test network`,
      `Spendable: ${straw(balance)}`,
      `Locked: ${straw(String(sum))}`,
      next
        ? `Next unlock: ${straw(next.amount)} at height ${count(next.unlocks_at_height)}`
        : "Nothing waits to unlock.",
      window.part ? `Part of the payout window: ${percent(window.part)}` : "",
      `${this.page}/address/${address}`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  async warnings(): Promise<string> {
    const { standing, history, not_measured = [] } = await this.barn.warnings();
    const past = history.filter(({ ended_at }) => ended_at !== null).slice(0, 5);
    return [
      ...(standing.length > 0
        ? [
            ...standing.map((one) =>
              warningWords({ ...one, value: one.value ?? one.peak }),
            ),
            ...not_measured.map(({ says }) => says),
          ]
        : quietWords(not_measured)),
      ...(past.length > 0 ? ["", "Before that:"] : []),
      ...past.map(
        ({ cause, level, started_at, ended_at, peak }) =>
          `${when(started_at)} to ${when(ended_at ?? 0)}: ${level}, ${cause === "part" ? `${percent(peak)} in one address` : `${peak.toFixed(1)} times the average hashrate`}`,
      ),
      `${this.page}/field`,
    ].join("\n");
  }

  docs(name: string): string {
    const topic = this.topics.find((one) => one.name === name);
    return topic ? `${topic.title}: ${topic.url}` : "There is no such page.";
  }

  release(): string {
    const all = this.releases().filter((release) => release !== null);
    if (all.length === 0) {
      return `There is no release yet. The release key is \`${RELEASE_KEY}\`.`;
    }
    // Links alone: the bot checks no signature, so it vouches for no checksum
    // (Q91). The page lists them, and the download page says how to check them.
    return fit(
      [
        ...all.map(
          ({ repository, version, page }) => `**${repository} ${version}**\n${page}`,
        ),
        `Release key: \`${RELEASE_KEY}\`\nHow to check a file: https://donotbuystraw.com/docs/download`,
      ].join("\n"),
    );
  }
}
