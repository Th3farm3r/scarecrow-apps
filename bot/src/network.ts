// Posts the network's news: warnings, reorganizations, every 1,000th block,
// releases, and a summary of each day. The wording is fixed.
//
// It asks the Barn every few seconds and remembers what it told. So nothing is
// told twice, and nothing is missed while the bot or the Barn is away.
import type { Barn, Status, Warning } from "./barn.ts";
import type { Release } from "./releases.ts";
import { DAY, dayOf, type Store } from "./store.ts";
import {
  clearedWords,
  count,
  fit,
  hashrate,
  quietWords,
  straw,
  warningWords,
  when,
} from "./words.ts";

const DEEP = 3;
const ROUND = 1000;

const warningKey = ({ cause, level, started_at }: Warning) =>
  `${cause} ${level} ${started_at}`;

/** What was told of the warnings: whether each one still stood. */
type Told = Record<
  string,
  { cause: string; level: string; peak: number; stands: boolean }
>;

// Links alone: the bot checks no signature, so it vouches for no checksum (Q91).
export const releaseWords = ({ repository, version, page }: Release) =>
  fit(
    `New release of ${repository}: ${version}\n${page}\nCheck the list's signature before you run anything: https://donotbuystraw.com/docs/download`,
  );

/** What the bot remembers of a chain. None of it may outlive a rehearsal. */
export const CHAIN_FACTS = ["warnings", "reorganizations", "round", "day"];

export class Network {
  private readonly barn: Barn;
  private readonly store: Store;
  private readonly now: () => number;
  private readonly post: (text: string) => Promise<void>;
  private readonly page: string;

  constructor(options: {
    barn: Barn;
    store: Store;
    now: () => number;
    post: (text: string) => Promise<void>;
    page: string;
  }) {
    this.barn = options.barn;
    this.store = options.store;
    this.now = options.now;
    this.post = options.post;
    this.page = options.page;
  }

  private fact<Value>(name: string): Value | undefined {
    const text = this.store.fact(name);
    return text === undefined ? undefined : (JSON.parse(text) as Value);
  }

  private remember(name: string, value: unknown) {
    this.store.setFact(name, JSON.stringify(value));
  }

  async look() {
    const status = await this.barn.status();
    const { history, reorganizations } = await this.barn.warnings();
    await this.warnings(history);
    await this.reorganized(reorganizations);
    await this.round(status);
    await this.daily(status);
  }

  private async warnings(history: Warning[]) {
    const told = this.fact<Told>("warnings");
    const now: Told = {};
    for (const warning of history.toReversed()) {
      const { cause, level, peak, ended_at, started_at } = warning;
      const key = warningKey(warning);
      const stands = ended_at === null;
      // At the very first look, what there is already is not news.
      if (told) {
        if (!told[key]) {
          await this.post(
            `${warningWords({ cause, level, started_at, value: peak })}\n${this.page}/field`,
          );
        }
        if (!stands && (told[key]?.stands ?? true))
          await this.post(clearedWords(warning));
      }
      now[key] = { cause, level, peak, stands };
      this.remember("warnings", { ...told, ...now });
    }
    // A warning is gone without an end if the share that raised it was undone.
    for (const [key, gone] of Object.entries(told ?? {})) {
      if (gone.stands && !now[key]) await this.post(clearedWords(gone));
    }
    this.remember("warnings", now);
  }

  private async reorganized(
    all: { time: number; depth: number; fork_height: number; new_block: string }[],
  ) {
    const told = this.fact<string[]>("reorganizations");
    const key = (one: { time: number; new_block: string }) =>
      `${one.time} ${one.new_block}`;
    if (told) {
      for (const one of all.toReversed()) {
        if (told.includes(key(one)) || one.depth <= DEEP) continue;
        await this.post(
          `The chain was reorganized: ${one.depth} blocks after height ${count(one.fork_height)} were replaced, at ${when(one.time)}. Transfers in them return to the pool unless the new blocks have them too.\n${this.page}/field`,
        );
      }
    }
    this.remember("reorganizations", all.map(key));
  }

  private async round({ height }: Status) {
    const round = Math.floor(height / ROUND);
    const told = this.fact<number>("round");
    if (told !== undefined && round > told) {
      const block = await this.barn.block(String(round * ROUND));
      if (!block) return;
      await this.post(
        `Block ${count(block.height)} is in. It paid ${straw(block.reward)} to ${block.payouts.length} miners and the treasury.\n${this.page}/block/${block.height}`,
      );
    }
    if (told === undefined || round > told) this.remember("round", round);
  }

  private async daily(status: Status) {
    const day = dayOf(this.now());
    const start = this.fact<{ day: string; height: number }>("day");
    if (start?.day === day) return;
    // After a longer absence the numbers would not be those of one day.
    if (start?.day === dayOf(this.now() - DAY)) {
      const standing = status.warning;
      await this.post(
        [
          `**The network on ${start.day}**`,
          `Blocks: ${count(Math.max(0, status.height - start.height))}, up to height ${count(status.height)}`,
          `Miners: ${count(status.miners_last_day)} addresses found shares`,
          `Hashrate: ${hashrate(status.hashrate)}`,
          `Straw so far: ${straw(status.issued)}`,
          ...(standing
            ? [warningWords({ ...standing, value: standing.value ?? standing.peak })]
            : quietWords(status.not_measured)),
        ].join("\n"),
      );
    }
    this.remember("day", { day, height: status.height });
  }

  /** Tells of a release once. At the very first look, it is not news. */
  async released(repository: string, release: Release | null) {
    const told = this.fact<string>(`release ${repository}`);
    const version = release?.version ?? "";
    if (told === version) return;
    if (told !== undefined && release) await this.post(releaseWords(release));
    if (told === undefined || release) this.remember(`release ${repository}`, version);
  }
}
