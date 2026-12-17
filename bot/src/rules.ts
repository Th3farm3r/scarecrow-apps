// The fixed rules against spam and raids. No AI takes part, so nobody can
// talk them into anything.
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { DAY, HOUR } from "./store.ts";

const MINUTE = 60_000;

export const RAID_JOINS = 10;
export const RAID_LASTS = 15 * MINUTE;
export const HOLD = 10 * MINUTE;
export const HOLD_YOUNG = 24 * HOUR;
/** A Discord account younger than this is held for longer. */
export const YOUNG = 7 * DAY;
export const TIMEOUT = HOUR;
/** Timeouts and kicks an hour, outside raid mode. */
export const CEILING = 5;

/** More messages than this in a minute make a member's message worth a look. */
const PACE = 8;

const SAME_IN_CHANNELS = 3;
const MOST_LINKS = 5;
const MOST_MENTIONS = 5;

/** Counts who joins, and says when that is a raid. */
export class Joins {
  private times: number[] = [];

  /** Whether more than 10 joined within 60 seconds, this one included. */
  burst(now: number): boolean {
    this.times = [...this.times.filter((time) => time > now - MINUTE), now];
    return this.times.length > RAID_JOINS;
  }

  forget() {
    this.times = [];
  }
}

/** Says when somebody writes more than 8 messages in a minute. */
export class Pace {
  private readonly times = new Map<string, number[]>();

  tooFast(member: string, now: number): boolean {
    const times = (this.times.get(member) ?? []).filter((time) => time > now - MINUTE);
    times.push(now);
    const fast = times.length > PACE;
    // One look a burst is enough.
    if (fast) this.times.delete(member);
    else this.times.set(member, times);
    return fast;
  }
}

/** The patterns of a file, which is read again whenever it changes. */
export class Patterns {
  private readonly path: string;
  private changed = -1;
  private patterns: RegExp[] = [];

  constructor(path: string) {
    this.path = path;
    this.read();
  }

  private read() {
    const { mtimeMs } = statSync(this.path);
    if (mtimeMs === this.changed) return;
    this.changed = mtimeMs;
    this.patterns = readFileSync(this.path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => new RegExp(line, "isu"));
  }

  match(text: string): boolean {
    try {
      this.read();
    } catch (error) {
      // A slip in the file must not switch the other rules off.
      console.error(`${basename(this.path)} stays as it was: ${error}`);
    }
    return this.patterns.some((pattern) => pattern.test(text));
  }
}

export interface Post {
  id: string;
  channel: string;
  member: string;
  text: string;
  mentions: number;
  /** Whether it is the first that a newcomer writes. */
  first: boolean;
}

export interface Finding {
  rule: string;
  /** The messages to delete, by channel. */
  posts: { id: string; channel: string }[];
}

const links = (text: string) =>
  text.match(/https?:\/\/\S+|\bdiscord(app)?\.(gg|com\/invite)\/\S+/gi)?.length ?? 0;

export class Spam {
  private readonly patterns: Patterns;
  /** What members wrote in the last minute, kept in memory alone. */
  private recent: { time: number; key: string; id: string; channel: string }[] = [];

  constructor(patterns: Patterns) {
    this.patterns = patterns;
  }

  check(post: Post, now: number): Finding | null {
    const own = { id: post.id, channel: post.channel };
    const key = `${post.member} ${post.text.toLowerCase().replace(/\s+/g, " ").trim()}`;
    this.recent = this.recent.filter(({ time }) => time > now - MINUTE);
    if (post.text.trim() !== "") this.recent.push({ time: now, key, ...own });

    const same = this.recent.filter((other) => other.key === key);
    if (new Set(same.map(({ channel }) => channel)).size >= SAME_IN_CHANNELS) {
      this.recent = this.recent.filter((other) => other.key !== key);
      return {
        rule: "the same message in 3 or more channels within a minute",
        posts: same.map(({ id, channel }) => ({ id, channel })),
      };
    }
    const rule =
      links(post.text) > MOST_LINKS
        ? "more than 5 links in one message"
        : post.mentions > MOST_MENTIONS
          ? "more than 5 mentions in one message"
          : post.first && links(post.text) > 0
            ? "a newcomer's first message with a link"
            : this.patterns.match(post.text)
              ? "a text from the scam patterns file"
              : null;
    return rule ? { rule, posts: [own] } : null;
  }
}
