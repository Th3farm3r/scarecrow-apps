// The weekly letter: what the project did, in lines that the Farmer approved,
// and the network's numbers of the week, every Monday. The model has no part
// in it (Q109).
import type { Barn } from "./barn.ts";
import { ownLinksOnly } from "./links.ts";
import { DAY, dayOf, HOUR, type Store } from "./store.ts";
import { count, fit, hashrate, straw } from "./words.ts";

/** The hour of a Monday, UTC, from which on the letter goes out. */
export const LETTER_HOUR = 17;
/** How long GitHub may be away before the letter goes without its lines. */
export const WAIT_FOR_LINES = 3 * HOUR;
/** What the lines may take, so that the numbers fit below them. */
export const MOST_LINES = 1300;
/** The chain's reorganizations up to this depth are everyday things. */
const DEEP = 3;

/** The project's lines for the letter of a day, or null if there are none. */
export type Lines = (day: string) => Promise<string | null>;

/** The file of a day in the repository's `bot/letters/`. */
export async function linesOn(raw: string, day: string): Promise<string | null> {
  const url = `${raw}/Th3farm3r/scarecrow-apps/main/bot/letters/${day}.md`;
  const response = await fetch(url, {
    headers: { "user-agent": "scarecrow-bot" },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${new URL(url).host} answers ${response.status}`);
  return (await response.text()).trim() || null;
}

/** The lowest block of a chain that is not older than a time. */
async function firstSince(barn: Barn, height: number, seconds: number) {
  let [low, high] = [0, height];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const block = await barn.block(String(middle));
    if (block && block.timestamp >= seconds) high = middle;
    else low = middle + 1;
  }
  return low;
}

const date = (time: number) =>
  new Date(time).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

/** The network's numbers of the seven days before a time. */
export async function weekNumbers(barn: Barn, page: string, now: number) {
  const from = Math.floor((now - 7 * DAY) / 1000);
  const status = await barn.status();
  const { history, reorganizations } = await barn.warnings();
  const first = await firstSince(barn, status.height, from);
  const blocks = status.height - first + 1;
  const [oldest, newest] = [
    await barn.block(String(first)),
    await barn.block(String(status.height)),
  ];
  const apart =
    oldest && newest && blocks > 1
      ? (newest.timestamp - oldest.timestamp) / (blocks - 1)
      : null;
  const warnings = history.filter(
    ({ level, started_at }) => level !== "notice" && started_at >= from,
  ).length;
  const deep = reorganizations.filter(
    ({ depth, time }) => depth > DEEP && time >= from,
  ).length;
  return [
    "**The network this week**",
    `Blocks: ${count(blocks)}, up to height ${count(status.height)}`,
    ...(apart === null
      ? []
      : [`Time between blocks: ${Math.round(apart)} seconds on average`]),
    `Hashrate now: ${hashrate(status.hashrate)}`,
    `Miners in the last day: ${count(status.miners_last_day)} addresses`,
    `Straw so far: ${straw(status.issued)}`,
    `Hashrate warnings: ${count(warnings)}`,
    ...(deep > 0 ? [`Reorganizations deeper than ${DEEP} blocks: ${count(deep)}`] : []),
    `More: ${page}`,
  ].join("\n");
}

export class Letter {
  private readonly options: {
    barn: Barn;
    store: Store;
    now: () => number;
    post: (text: string) => Promise<void>;
    page: string;
    lines: Lines;
  };

  constructor(options: Letter["options"]) {
    this.options = options;
  }

  /** Posts the letter if it is a Monday evening and it is still to come. */
  async look() {
    const { barn, store, now, post, page, lines } = this.options;
    const time = now();
    const today = dayOf(time);
    const due = Date.parse(`${today}T00:00:00Z`) + LETTER_HOUR * HOUR;
    if (new Date(time).getUTCDay() !== 1 || time < due) return;
    if (store.fact("letter") === today) return;

    let written: string | null = null;
    try {
      written = await lines(today);
    } catch (error) {
      if (time < due + WAIT_FOR_LINES) throw error;
      console.error(`the letter goes without its lines: ${error}`);
    }
    const numbers = await weekNumbers(barn, page, time);
    await post(
      [
        `**The week on the farm, ${date(time - 7 * DAY)} to ${date(time)}**`,
        ...(written ? [fit(ownLinksOnly(written), MOST_LINES)] : []),
        numbers,
      ].join("\n\n"),
    );
    store.setFact("letter", today);
  }
}
