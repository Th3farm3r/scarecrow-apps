// What the field is drawn from: the payout window and the blocks, as the
// node gives them. Windows are read every few minutes of chain time and the
// edges move between them; the native side keeps those that can't change.

import { type Bale, type FieldWindow, native } from "./native";

/** Shares between two windows that are read: five minutes of chain time. */
export const STEP = 30;
/** The shares of a payout window. */
export const WINDOW = 2160;
/** A share every 10 seconds. */
export const SHARE_SECONDS = 10;

/** A miner of the field: 0 is you, the others numbered as they first appear, by size. */
export type Parts = Map<number, number>;

export class Chain {
  tipShare = 0;
  tipBlock = 0;
  /** The window at the tip, read when a share comes. */
  live: FieldWindow | null = null;
  private windows = new Map<number, FieldWindow>();
  private asked = new Set<number>();
  private bales = new Map<number, Bale>();
  /** The same, by height. */
  private sorted: Bale[] = [];
  private balesAsked = new Set<number>();
  private numbers = new Map<string, number>();
  trouble: unknown = undefined;
  /** Called when windows that were asked for arrive. */
  onRead: () => void = () => {};

  /** The miner's number: you are 0, and the others keep theirs, up to 13. */
  numberOf(address: string, yours: boolean, sizes: [string, number][]) {
    if (yours) return 0;
    const known = this.numbers.get(address);
    if (known !== undefined) return known;
    // Those met together are numbered by size, the largest first.
    for (const [other] of sizes.filter(([other]) => !this.numbers.has(other))) {
      this.numbers.set(other, Math.min(13, this.numbers.size + 1));
    }
    return this.numbers.get(address) ?? 13;
  }

  /** Each miner's part of a window, by number. */
  partsOf(window: FieldWindow): { parts: Parts; addresses: Map<number, string> } {
    const sizes = window.parts
      .filter(({ yours }) => !yours)
      .map(({ address, part }) => [address, part] as [string, number])
      .sort((a, b) => b[1] - a[1]);
    const parts: Parts = new Map();
    const addresses = new Map<number, string>();
    for (const { address, part, yours } of window.parts) {
      const number = this.numberOf(address, yours, sizes);
      parts.set(number, (parts.get(number) ?? 0) + part);
      if (!addresses.has(number) || number === 0) addresses.set(number, address);
    }
    return { parts, addresses };
  }

  async readTip() {
    try {
      const tip = await native.fieldTip();
      const grew = tip.share_height !== this.tipShare;
      this.tipShare = tip.share_height;
      this.tipBlock = tip.block_height;
      if (grew || !this.live) {
        const [live] = await native.fieldWindows([tip.share_height]);
        this.live = live ?? null;
      }
      this.trouble = undefined;
      return grew;
    } catch (error) {
      this.trouble = error;
      return false;
    }
  }

  /** The windows around `at`, read if they aren't here yet. */
  windowsAround(at: number): [FieldWindow | undefined, FieldWindow | undefined] {
    const below = Math.max(1, Math.floor(at / STEP) * STEP);
    const above = below + STEP;
    this.want([below, above, above + STEP]);
    return [this.windows.get(below), this.windows.get(above)];
  }

  /** Reads windows in the background, once each. */
  want(heights: number[]) {
    const missing = heights
      .map((height) => Math.max(1, Math.min(height, this.tipShare)))
      .filter((height) => !this.windows.has(height) && !this.asked.has(height))
      .slice(0, 200);
    if (missing.length === 0 || this.tipShare === 0) return;
    for (const height of missing) this.asked.add(height);
    native.fieldWindows(missing).then(
      (windows) => {
        for (const window of windows) this.windows.set(window.height, window);
        this.onRead();
        // A window near the tip may still change: it is asked again later.
        for (const height of missing) {
          if (height + 60 > this.tipShare) this.asked.delete(height);
        }
      },
      (error) => {
        this.trouble = error;
        for (const height of missing) this.asked.delete(height);
      },
    );
  }

  window(height: number) {
    return this.windows.get(height);
  }

  /** The newest block whose share is at or below `share`, of those read. */
  blockAt(share: number): Bale | undefined {
    let low = 0;
    let high = this.sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.sorted[middle]?.share_height ?? 0) <= share) low = middle + 1;
      else high = middle;
    }
    return this.sorted[low - 1];
  }

  bale(height: number) {
    return this.bales.get(height);
  }

  /** Reads the blocks around the share `at`, as far as the bales reach. */
  balesAround(at: number) {
    if (this.tipBlock === 0) return;
    // Between the nearest blocks read on either side, or the start and the
    // tip, the block is guessed where it would be at their pace: early on
    // every share may be a block, later one in a dozen.
    const below = this.blockAt(at);
    const above = this.sorted[below ? this.sorted.indexOf(below) + 1 : 0];
    const low = below ?? { height: 0, share_height: 0 };
    const high = above ?? { height: this.tipBlock, share_height: this.tipShare };
    const guess =
      below && above && above.height === below.height + 1
        ? below.height
        : Math.round(
            low.height +
              ((at - low.share_height) * (high.height - low.height)) /
                Math.max(1, high.share_height - low.share_height),
          );
    const from = Math.max(1, guess - 20);
    const to = Math.min(this.tipBlock, guess + 20);
    const missing = [];
    for (let height = from; height <= to; height += 1) {
      if (!this.bales.has(height) && !this.balesAsked.has(height)) missing.push(height);
    }
    if (missing.length === 0) return;
    const first = Math.min(...missing);
    const last = Math.max(...missing);
    for (let height = first; height <= last; height += 1) this.balesAsked.add(height);
    native.fieldBlocks(first, last).then(
      (bales) => {
        for (const bale of bales) this.bales.set(bale.height, bale);
        this.sorted = [...this.bales.values()].sort((a, b) => a.height - b.height);
        // The newest may still be replaced: they are asked again later.
        for (
          let height = Math.max(first, this.tipBlock - 3);
          height <= last;
          height += 1
        ) {
          this.balesAsked.delete(height);
        }
      },
      (error) => {
        this.trouble = error;
        for (let height = first; height <= last; height += 1)
          this.balesAsked.delete(height);
      },
    );
  }
}
