// Carries out what the rules and the judgement decide, writes every action in
// the log, and undoes it when a Helper says so. It has no way to ban anyone.
import {
  DiscordAPIError,
  type Guild,
  type GuildMember,
  type Role,
  type TextChannel,
} from "discord.js";
import type { Config } from "./config.ts";
import { ownLinksOnly } from "./links.ts";
import {
  CEILING,
  type Finding,
  HOLD,
  HOLD_YOUNG,
  Joins,
  RAID_LASTS,
  TIMEOUT,
  YOUNG,
} from "./rules.ts";
import {
  type Action,
  type ActionKind,
  DAY,
  HOUR,
  type Layer,
  type Store,
} from "./store.ts";
import type { Verdict } from "./thinker.ts";

/** A timeout for what the judgement found. The most allowed is an hour. */
const JUDGED_TIMEOUT = HOUR / 2;

export interface Place {
  guild: Guild;
  log: TextChannel;
  helper: Role;
  newcomer: Role;
}

/** The message that an action is about. */
export interface Cause {
  id: string;
  channel: TextChannel;
  text: string;
}

export class Moderation {
  private readonly place: Place;
  private readonly config: Config;
  private readonly store: Store;
  private readonly now: () => number;
  private readonly joins = new Joins();
  private alerted = -HOUR;
  private last: Promise<void> = Promise.resolve();

  constructor(place: Place, config: Config, store: Store, now: () => number) {
    this.place = place;
    this.config = config;
    this.store = store;
    this.now = now;
  }

  /** The Farmer, the Helpers and other bots. Nothing is ever done to them. */
  isExempt(member: GuildMember): boolean {
    return member.user.bot || this.mayUndo(member);
  }

  mayUndo(member: GuildMember): boolean {
    return (
      member.id === this.place.guild.ownerId ||
      member.roles.cache.has(this.place.helper.id)
    );
  }

  isHeld(member: GuildMember): boolean {
    return member.roles.cache.has(this.place.newcomer.id);
  }

  private get raid(): boolean {
    return this.store.fact("raid") !== undefined;
  }

  /** Writes in the log. Only an alert notifies anyone. */
  private async log(text: string, alert = false, quoted?: string): Promise<string> {
    const { log, helper } = this.place;
    const { id } = await log.send({
      content: alert ? `${helper} ${text}` : text,
      // Whole, because `/undo` takes the text from here.
      ...(quoted ? { embeds: [{ description: quoted }] } : {}),
      allowedMentions: { parse: [], roles: alert ? [helper.id] : [] },
    });
    return id;
  }

  /** Records an action, does it unless this is the trial, and logs it. */
  private async act(
    action: {
      kind: ActionKind;
      member: GuildMember | null;
      layer: Layer;
      what: string;
      why: string;
      cause?: Cause;
      alert?: boolean;
    },
    work: () => Promise<unknown>,
  ) {
    const { kind, member, layer, what, why } = action;
    const trial = !this.config.act;
    const id = this.store.act({
      time: this.now(),
      kind,
      member: member?.id ?? null,
      layer,
      trial,
    });
    const text = action.cause?.text;
    if (trial) {
      await this.log(
        `**#${id}, trial.** I would have: ${what}. ${why}`,
        action.alert,
        text,
      );
      return;
    }
    try {
      await work();
    } catch (error) {
      this.store.drop(id);
      await this.log(
        `I could not do this: ${what}. Discord says: ${error}. ${why}`,
        false,
        text,
      );
      return;
    }
    const entry = await this.log(
      `**#${id}.** Done: ${what}. ${why}\nA Helper can undo it: \`/undo ${id}\``,
      action.alert,
      text,
    );
    if (action.cause && layer === "rules") {
      this.store.deleted(id, action.cause.channel.id, entry);
    }
  }

  private named = (member: GuildMember) => `${member} (${member.user.tag}, ${member.id})`;

  async joined(member: GuildMember) {
    if (member.user.bot) return;
    const now = this.now();
    const young = now - member.user.createdTimestamp < YOUNG;
    const until = now + (young ? HOLD_YOUNG : HOLD);
    const burst = this.joins.burst(now);
    const raided = this.raid;
    if (burst) this.store.setFact("raid", String(now + RAID_LASTS));
    this.store.arrived(member.id, until, this.config.act);
    const hold = () => member.roles.add(this.place.newcomer);
    if (burst && !raided) {
      await this.act(
        {
          kind: "raid",
          member: null,
          layer: "rules",
          what: "raid mode. Whoever joins now can read and not post until it ends, 15 minutes after the last burst",
          why: "More than 10 people joined within 60 seconds. I cannot switch slow mode on: please do that in the public channels if people are posting.",
          alert: true,
        },
        hold,
      );
      return;
    }
    if (raided) {
      // The entry of the raid stands for them all.
      if (this.config.act) await hold();
      return;
    }
    await this.act(
      {
        kind: "hold",
        member,
        layer: "rules",
        what: `give ${this.named(member)} the Newcomer role for ${young ? "24 hours" : "10 minutes"}`,
        why: young
          ? "New member, and the account is younger than 7 days."
          : "New member.",
      },
      hold,
    );
  }

  /** Ends what is over. It is called every few seconds. */
  async tick() {
    const raid = this.store.fact("raid");
    if (raid !== undefined) {
      if (this.now() < Number(raid)) return;
      this.store.dropFact("raid");
      await this.log("Raid mode is over: 15 minutes without a burst.");
    }
    // One that Discord refuses is tried again, and holds up nobody else.
    for (const { member } of this.store.due(this.now())) {
      await this.release(member).catch((error) =>
        console.error(`still a newcomer, I try again: ${error}`),
      );
    }
  }

  /** Null only for somebody who has left, and not when Discord gives an error. */
  private find(id: string): Promise<GuildMember | null> {
    return this.place.guild.members.fetch(id).catch((error) => {
      if (error instanceof DiscordAPIError && error.status === 404) return null;
      throw error;
    });
  }

  private async release(id: string) {
    const member = await this.find(id);
    // Whoever has left needs no release.
    if (member) await member.roles.remove(this.place.newcomer);
    this.store.released(id);
  }

  /** Whether the ceiling is reached. The Helpers are told of it once an hour. */
  private async atCeiling(): Promise<boolean> {
    if (this.raid) return false;
    const recent = this.store
      .actions(this.now() - HOUR, !this.config.act)
      .filter(({ kind }) => kind === "timeout" || kind === "kick");
    if (recent.length < CEILING) return false;
    if (this.now() - this.alerted >= HOUR) {
      this.alerted = this.now();
      await this.log(
        `I have reached my limit of ${CEILING} timeouts and kicks an hour. Until it is over I only delete spam, and leave the rest to you.`,
        true,
      );
    }
    return true;
  }

  private past(member: GuildMember, layer: Layer, kind: ActionKind): boolean {
    return this.store
      .actions(this.now() - DAY, !this.config.act, member.id)
      .some((action) => action.layer === layer && action.kind === kind);
  }

  /** One case at a time, so that two at once cannot pass the ceiling. */
  private inTurn(work: () => Promise<void>): Promise<void> {
    const turn = this.last.then(work);
    this.last = turn.catch(() => {});
    return turn;
  }

  spam = (member: GuildMember, cause: Cause, finding: Finding) =>
    this.inTurn(() => this.onSpam(member, cause, finding));

  judged = (member: GuildMember, cause: Cause, verdict: Verdict) =>
    this.inTurn(() => this.onJudged(member, cause, verdict));

  private async onSpam(member: GuildMember, cause: Cause, { rule, posts }: Finding) {
    const again = this.past(member, "rules", "timeout");
    const kind = (await this.atCeiling()) ? "delete" : again ? "kick" : "timeout";
    const then = {
      delete: "",
      kick: " and kick them",
      timeout: " and time them out for 1 hour",
    }[kind];
    const messages = posts.length === 1 ? "the message" : `${posts.length} messages`;
    await this.act(
      {
        kind,
        member,
        layer: "rules",
        what: `delete ${messages} of ${this.named(member)}${then}`,
        why: `Rule: ${rule}${again ? ", the second time within a day" : ""}. In ${cause.channel}:`,
        cause,
      },
      async () => {
        for (const { id, channel } of posts) {
          const where = this.place.guild.channels.cache.get(channel);
          // A Helper may have been faster.
          if (where?.isTextBased()) await where.messages.delete(id).catch(() => null);
        }
        const why = `Scarecrow bot: ${rule}`;
        if (kind === "timeout") await member.timeout(TIMEOUT, why);
        if (kind === "kick") await member.kick(why);
      },
    );
  }

  /** First a warning, then a timeout, and only then a kick, within a day. */
  private async onJudged(member: GuildMember, cause: Cause, { breaks, notice }: Verdict) {
    const warned = this.past(member, "judgement", "warn");
    const timed = this.past(member, "judgement", "timeout");
    const kind = !warned ? "warn" : !timed ? "timeout" : "kick";
    if (kind !== "warn" && (await this.atCeiling())) return;
    const what = {
      warn: `warn ${this.named(member)} in ${cause.channel}`,
      timeout: `time ${this.named(member)} out for 30 minutes`,
      kick: `kick ${this.named(member)}`,
    }[kind];
    const ending = {
      warn: "This is a warning.",
      timeout: "That is 30 minutes of quiet.",
      kick: "That was the third time today. The way out is this way.",
    }[kind];
    // The model wrote the notice: its links go to the project alone (Q91).
    const said = `${ownLinksOnly(notice)} ${ending}`.trim();
    await this.act(
      {
        kind,
        member,
        layer: "judgement",
        what,
        why: `Judgement: ${breaks}. What I say in the channel: "${said}" The message:`,
        cause,
      },
      async () => {
        const why = `Scarecrow bot: ${breaks}`;
        if (kind === "timeout") await member.timeout(JUDGED_TIMEOUT, why);
        if (kind === "kick") await member.kick(why);
        await cause.channel.send({
          content: `${member} ${said}`,
          allowedMentions: { users: [member.id] },
        });
      },
    );
  }

  /** Writes a deleted message again, with the text that the log has. */
  private async restore({ member, channel, entry }: Action): Promise<boolean> {
    if (channel === null || entry === null) return false;
    const where = this.place.guild.channels.cache.get(channel);
    const logged = await this.place.log.messages.fetch(entry).catch(() => null);
    const text = logged?.embeds[0]?.description;
    if (!text || !where?.isTextBased()) return false;
    await where.send({
      content: `Restored message from <@${member}>:`,
      embeds: [{ description: text }],
      allowedMentions: { parse: [] },
    });
    return true;
  }

  /** Undoes an action, and says what came of it. */
  async undo(id: number, by: GuildMember): Promise<string> {
    const action = this.store.action(id);
    if (!action) return `There is no action #${id}.`;
    if (action.undone) return `#${id} is undone already.`;
    const { kind, member: who } = action;
    let result = "It no longer counts against anyone.";
    if (!action.trial) {
      const member = who === null ? null : await this.find(who);
      if (kind === "timeout") {
        await member?.timeout(null, "undone by a Helper");
        result = "The timeout is over.";
      } else if (kind === "kick") {
        result =
          "I cannot bring anyone back. They can join again with the invite, and it no longer counts against them.";
      } else if (kind === "hold" && who !== null) {
        await this.release(who);
        result = "The Newcomer role is gone.";
      } else if (kind === "raid") {
        this.store.dropFact("raid");
        this.joins.forget();
        result =
          "Raid mode is over. Those who joined are released when their own time is up.";
      }
      if (await this.restore(action)) result += " The deleted message is back.";
    }
    this.store.undo(id);
    await this.log(`${by.user.tag} undid #${id}. ${result}`);
    return `#${id} is undone. ${result}`;
  }
}
