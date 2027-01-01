// Puts the parts together: what comes from Discord, and in which order it is
// looked at.
import {
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  Client,
  Events,
  GatewayIntentBits,
  type GuildMember,
  type Message,
  MessageFlags,
  type MessageReaction,
  MessageType,
  type PartialMessageReaction,
  Partials,
  PermissionFlagsBits,
  TextChannel,
} from "discord.js";
import { Away, type Barn, type Status } from "./barn.ts";
import { Commands, commandList } from "./commands.ts";
import type { Config } from "./config.ts";
import type { Topic } from "./knowledge.ts";
import { Letter, type Lines } from "./letter.ts";
import { ownLinksOnly } from "./links.ts";
import { Moderation, type Place } from "./moderation.ts";
import { CHAIN_FACTS, Network } from "./network.ts";
import { hidePhrase, holdsPhrase } from "./phrase.ts";
import type { Release } from "./releases.ts";
import { weekly } from "./reports.ts";
import { Pace, type Patterns, Spam } from "./rules.ts";
import { DAY, HOUR, type Store } from "./store.ts";
import { type Said, Spent, type Thinker } from "./thinker.ts";
import { postTour, TOUR, TOUR_POST, welcome } from "./welcome.ts";
import {
  fit,
  helperIsDeaf,
  NOT_STARTED,
  nobodyHelps,
  noLetter,
  phraseAlert,
  SPENT,
  TROUBLE,
  tooMany,
} from "./words.ts";

/** Answers for one person in an hour. */
export const PER_PERSON = 5;
/** Members whose flags make a message worth a look. One Helper is enough. */
const FLAGS = 2;
const FLAG = "🚩";
/** Messages of a channel that are kept in memory, to understand the next one. */
const EARLIER = 6;

const SECOND = 1000;

export interface Parts {
  config: Config;
  store: Store;
  barn: Barn;
  thinker: Thinker;
  patterns: Patterns;
  /** Words that make a message worth a look. */
  insults: Patterns;
  topics: Topic[];
  /** The text of welcome.md. */
  welcome: string;
  /** The newest release of a repository. */
  newestRelease: (repository: string) => Promise<Release | null>;
  /** The project's lines for the weekly letter of a day. */
  lines: Lines;
  reports: string;
  now: () => number;
  /** Where Discord is. A test has its own. */
  discord?: string;
  /** False in tests, which move the time themselves. */
  timers?: boolean;
}

/** The permissions it needs. Those it must not have are checked as well. */
const NEEDED = [
  "ViewChannel",
  "SendMessages",
  "EmbedLinks",
  "ReadMessageHistory",
  "ManageMessages",
  "ModerateMembers",
  "KickMembers",
  "ManageRoles",
] as const;
const REFUSED = ["Administrator", "BanMembers", "ManageGuild", "ManageChannels"] as const;

export class Bot {
  private readonly parts: Parts;
  readonly client: Client;
  private readonly spam: Spam;
  private readonly commands: Commands;
  private readonly pace = new Pace();
  /** When each message was judged, so that none is twice. */
  private readonly looked = new Map<string, number>();
  private readonly asked = new Map<string, { times: number[]; told: boolean }>();
  private readonly heard = new Map<string, Said[]>();
  /** When each member was last told about a phrase they posted. */
  private readonly phraseTold = new Map<string, number>();
  private readonly releases = new Map<string, Release | null>();
  private readonly timers: NodeJS.Timeout[] = [];
  private moderation: Moderation | undefined;
  private network: Network | undefined;
  private letter: Letter | undefined;
  private rules = "";

  constructor(parts: Parts) {
    this.parts = parts;
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.MessageContent,
      ],
      partials: [Partials.Message, Partials.Reaction, Partials.User],
      // Nothing it writes notifies anybody, unless a call says whom.
      allowedMentions: { parse: [], repliedUser: true },
      ...(parts.discord ? { rest: { api: parts.discord } } : {}),
    });
    this.spam = new Spam(parts.patterns);
    this.commands = new Commands({
      barn: parts.barn,
      page: parts.config.barn.page,
      topics: parts.topics,
      releases: () =>
        parts.config.releases.map((name) => this.releases.get(name) ?? null),
      started: parts.config.started,
    });
  }

  async start(token: string) {
    const ready = new Promise<void>((resolve, reject) => {
      this.client.once(Events.ClientReady, () => this.ready().then(resolve, reject));
    });
    await this.client.login(token);
    await ready;
  }

  async stop() {
    for (const timer of this.timers) clearInterval(timer);
    await this.client.destroy();
  }

  /** Finds the channels and roles it needs, and says which are missing. */
  private async place(): Promise<
    Place & { status: TextChannel; rules: TextChannel; letter: TextChannel | null }
  > {
    const { config } = this.parts;
    const guild = await this.client.guilds.fetch(config.server);
    const channels = await guild.channels.fetch();
    const roles = await guild.roles.fetch();
    const missing: string[] = [];
    const channel = (name: string) => {
      const found = channels.find((one) => one?.name === name);
      if (found instanceof TextChannel) return found;
      missing.push(`the text channel #${name}`);
      return undefined as never;
    };
    const role = (name: string) => {
      const found = roles.find((one) => one.name === name);
      if (found) return found;
      missing.push(`the role ${name}`);
      return undefined as never;
    };
    const { help, chat, appeals } = config.channels;
    for (const name of [help, ...chat, appeals]) channel(name);
    // Without the letter's channel it does everything else.
    const letter = channels.find((one) => one?.name === config.channels.letter);
    const place = {
      guild,
      letter: letter instanceof TextChannel ? letter : null,
      log: channel(config.channels.log),
      status: channel(config.channels.status),
      rules: channel(config.channels.rules),
      helper: role(config.roles.helper),
      newcomer: role(config.roles.newcomer),
    };
    const me = await guild.members.fetchMe();
    for (const name of NEEDED) {
      if (!me.permissions.has(PermissionFlagsBits[name])) {
        missing.push(`the permission ${name}`);
      }
    }
    if (missing.length > 0) throw new Error(`the server lacks: ${missing.join(", ")}`);
    const tooMuch = REFUSED.filter((name) =>
      me.permissions.has(PermissionFlagsBits[name]),
    );
    if (tooMuch.length > 0) {
      throw new Error(`I must not have these permissions: ${tooMuch.join(", ")}`);
    }
    if (me.roles.highest.comparePositionTo(place.newcomer) <= 0) {
      throw new Error("my own role must be above the Newcomer role");
    }
    return place;
  }

  private async ready() {
    const { config, store, barn, now, topics } = this.parts;
    const place = await this.place();
    if (!place.helper.mentionable) {
      console.error(`warning: ${helperIsDeaf(place.helper.name)}`);
      await place.log.send(helperIsDeaf(place.helper.name));
    }
    await place.guild.members.fetch();
    if (!place.helper.members.some((member) => !member.user.bot)) {
      console.error(`warning: ${nobodyHelps(place.helper.name)}`);
      await place.log.send(nobodyHelps(place.helper.name));
    }
    this.forgetTheRehearsal();
    this.moderation = new Moderation(place, config, store, now);
    this.network = new Network({
      barn,
      store,
      now,
      page: config.barn.page,
      post: async (text) => {
        await place.status.send(text);
      },
    });
    const { letter } = place;
    if (letter) {
      this.letter = new Letter({
        barn,
        store,
        now,
        page: config.barn.page,
        lines: this.parts.lines,
        post: async (text) => {
          await letter.send(text);
        },
      });
    } else {
      console.error(`warning: ${noLetter(config.channels.letter)}`);
      await place.log.send(noLetter(config.channels.letter));
    }
    await this.readRules(place.rules);
    await place.guild.commands.set(commandList(topics));

    const here = (id: string | null | undefined) => id === config.server;
    this.client.on(Events.GuildMemberAdd, (member) => {
      if (here(member.guild.id)) this.safely(this.moderation?.joined(member));
    });
    this.client.on(Events.MessageCreate, (message) => {
      if (here(message.guildId)) this.safely(this.heardMessage(message, true));
    });
    this.client.on(Events.MessageUpdate, (_, message) => {
      if (!here(message.guildId)) return;
      if (message.channelId === place.rules.id) this.safely(this.readRules(place.rules));
      const whole = message.partial ? message.fetch() : Promise.resolve(message);
      this.safely(whole.then((found) => this.heardMessage(found, false)));
    });
    this.client.on(Events.MessageReactionAdd, (reaction) => {
      if (reaction.emoji.name === FLAG && here(reaction.message.guildId)) {
        this.safely(this.flagged(reaction));
      }
    });
    this.client.on(Events.InteractionCreate, (interaction) => {
      if (!here(interaction.guildId)) return;
      if (interaction.isButton() && interaction.customId === TOUR) {
        this.safely(this.showAround(interaction));
      }
      if (interaction.isChatInputCommand()) this.safely(this.command(interaction));
    });
    this.client.on(Events.Error, (error) => console.error(`Discord: ${error}`));

    const tour = () =>
      postTour(place.rules, store, async (text) => {
        console.error(`warning: ${text}`);
        await place.log.send(text);
      });
    // A tour that cannot be posted must not keep the bot from its work.
    await tour().catch((error) => console.error(`the tour: ${error}`));

    // Whoever's time ran out while the bot was away waits no longer.
    await this.moderation.tick();
    await this.lookForReleases();
    if (this.parts.timers !== false) {
      const every = (seconds: number, work: () => Promise<unknown>) =>
        this.timers.push(setInterval(() => this.safely(work()), seconds * SECOND));
      every(5, () => this.tick());
      every(15, () => this.lookAtNetwork());
      every(600, () => this.lookForReleases());
      every(600, () => this.lookAtLetter());
      every(600, () => this.readRules(place.rules));
      every(600, tour);
    }
    console.log(`ready: ${config.act ? "acting" : "trial, nothing is done to anyone"}`);
  }

  /** One piece of work that fails must not end the others. */
  private safely(work: Promise<unknown> | undefined) {
    work?.catch((error) => {
      // The error itself holds the text of the request, which no log may keep.
      console.error(error instanceof Error ? error.stack : String(error));
    });
  }

  /** The server's rules, from the channel that has them. */
  private async readRules(channel: TextChannel) {
    const messages = await channel.messages.fetch({ limit: 50 });
    this.rules = [...messages.values()]
      // The button stands among the rules and is none.
      .filter(({ content }) => content !== TOUR_POST)
      .reverse()
      .map(({ content }) => content)
      .join("\n\n");
  }

  async tick() {
    const { store, now, reports } = this.parts;
    await this.moderation?.tick();
    weekly(store, reports, now());
    store.clean(now());
  }

  /**
   * Before the start, nothing of a chain is kept. At the first run after it,
   * nothing from before is: not the facts, and not the answers, which may
   * hold a rehearsal's numbers.
   */
  private forgetTheRehearsal() {
    const { config, store, now } = this.parts;
    if (config.started && store.fact("started") !== undefined) return;
    for (const name of CHAIN_FACTS) store.dropFact(name);
    store.forgetAnswers();
    if (config.started) store.setFact("started", String(now()));
    // A bot taken back before the start starts afresh again.
    else store.dropFact("started");
  }

  async lookAtNetwork() {
    if (!this.parts.config.started) return;
    try {
      await this.network?.look();
    } catch (error) {
      if (!(error instanceof Away)) throw error;
    }
  }

  async lookAtLetter() {
    if (!this.parts.config.started) return;
    try {
      await this.letter?.look();
    } catch (error) {
      // It tries again in ten minutes, and the letter waits that long.
      console.error(`the letter: ${error}`);
    }
  }

  async lookForReleases() {
    for (const repository of this.parts.config.releases) {
      try {
        const release = await this.parts.newestRelease(repository);
        this.releases.set(repository, release);
        await this.network?.released(repository, release);
      } catch (error) {
        console.error(`the releases of ${repository}: ${error}`);
      }
    }
  }

  /** The tour, for the eyes of whoever asked. The model has no part in it. */
  private async showAround(interaction: ChatInputCommandInteraction | ButtonInteraction) {
    const { guild, user } = interaction;
    const { status, help, log, ...others } = this.parts.config.channels;
    // Every channel of the settings but the one that members cannot see.
    const names = [status, help, ...Object.values(others).flat()];
    const channels = new Map(
      [...(guild?.channels.cache.values() ?? [])]
        .filter(({ name }) => names.includes(name) && name !== log)
        .map(({ name, id }) => [name, id] as const),
    );
    const name = interaction.inCachedGuild()
      ? interaction.member.displayName
      : user.displayName;
    await interaction.reply({
      content: welcome(this.parts.welcome, name, channels),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  private async command(interaction: ChatInputCommandInteraction) {
    const name = interaction.commandName;
    if (name === "start") return await this.showAround(interaction);
    if (name === "undo") {
      const member = await interaction.guild?.members.fetch(interaction.user.id);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const id = interaction.options.getInteger("id", true);
      await interaction.editReply(
        member && this.moderation?.mayUndo(member)
          ? await this.moderation.undo(id, member)
          : "Only a Helper can undo what I did.",
      );
      return;
    }
    await interaction.deferReply();
    const [option] = interaction.options.data;
    const text = await this.commands.answer(name, String(option?.value ?? ""));
    await interaction.editReply({ content: fit(text), allowedMentions: { parse: [] } });
  }

  private async heardMessage(message: Message, isNew: boolean) {
    const { store, config, now } = this.parts;
    const { moderation } = this;
    const channel = message.channel;
    if (!moderation || message.author.bot || message.webhookId) return;
    if (message.type !== MessageType.Default && message.type !== MessageType.Reply)
      return;
    if (!(channel instanceof TextChannel)) return;

    // First of all, because every minute counts (Q90). The message goes, the
    // member and the Helpers are told at most once an hour, and the rules
    // below see it with the phrase out of sight. Nothing answers it.
    const phrase = holdsPhrase(message.content);
    if (phrase) await this.phrasePosted(message, channel);
    const content = phrase ? hidePhrase(message.content) : message.content;

    const member =
      message.member ?? (await message.guild?.members.fetch(message.author.id));
    if (!member) return;
    const before = this.heard.get(channel.id) ?? [];
    const said = { author: member.displayName, text: content.slice(0, 1000) };
    const isPublic = channel.name !== config.channels.log;

    if (isPublic && !moderation.isExempt(member)) {
      const newcomer = store.newcomer(member.id);
      const finding = this.spam.check(
        {
          id: message.id,
          channel: channel.id,
          member: member.id,
          text: content,
          mentions:
            message.mentions.users.size +
            message.mentions.roles.size +
            (message.mentions.everyone ? 1 : 0),
          first: newcomer !== undefined && !newcomer.wrote,
        },
        now(),
      );
      store.wrote(member.id);
      const cause = { id: message.id, channel, text: content };
      if (finding) {
        await moderation.spam(member, cause, finding);
        return;
      }
      // Few messages are ever judged: those with a listed word, and those of
      // somebody who writes very fast. Members flag the others.
      const fast = isNew && this.pace.tooFast(member.id, now());
      if (fast || this.parts.insults.match(content)) {
        if (await this.judge(message, channel, member, before, content)) return;
      }
    }
    if (!isNew || phrase) return;
    this.heard.set(channel.id, [...before, said].slice(-EARLIER));
    await this.maybeAnswer(message, channel, member, before);
  }

  /** A recovery phrase was posted: it goes, and its owner and the Helpers are told. */
  private async phrasePosted(message: Message, channel: TextChannel) {
    const { config, now } = this.parts;
    if (config.act) {
      // Only its owner could want it kept, and a Helper may have been faster.
      await message.delete().catch((error) => {
        console.error(`a message with a recovery phrase was not deleted: ${error}`);
      });
    }
    const member = message.author.id;
    for (const [who, time] of this.phraseTold) {
      if (time <= now() - HOUR) this.phraseTold.delete(who);
    }
    if (this.phraseTold.has(member)) return;
    this.phraseTold.set(member, now());
    const helper = message.guild?.roles.cache.find(
      (role) => role.name === config.roles.helper,
    );
    await channel.send({
      content: phraseAlert(`<@${member}>`, String(helper ?? "A Helper"), config.act),
      allowedMentions: { users: [member], roles: helper ? [helper.id] : [] },
    });
  }

  /** Has the model judge a message. Says whether it broke a rule. */
  private async judge(
    message: Message,
    channel: TextChannel,
    member: GuildMember,
    earlier: Said[],
    content = hidePhrase(message.content),
  ): Promise<boolean> {
    const { config, now, thinker } = this.parts;
    const text = content.slice(0, 1000);
    // Whoever appeals may be angry, and is heard by people alone.
    if (text.trim() === "" || channel.name === config.channels.appeals) return false;
    for (const [id, time] of this.looked) {
      if (time <= now() - DAY) this.looked.delete(id);
    }
    if (this.looked.has(message.id)) return false;
    this.looked.set(message.id, now());
    const said = { author: member.displayName, text };
    const verdict = await thinker.judge(said, earlier, this.rules).catch((error) => {
      console.error(`no judgement: ${error}`);
      return null;
    });
    if (!verdict || verdict.breaks === "nothing") return false;
    const cause = { id: message.id, channel, text: content };
    await this.moderation?.judged(member, cause, verdict);
    return true;
  }

  /** Somebody flagged a message: one Helper or two members make it worth a look. */
  private async flagged(reaction: MessageReaction | PartialMessageReaction) {
    const { config, now } = this.parts;
    const { moderation } = this;
    const message = await reaction.message.fetch();
    const { channel, guild } = message;
    if (!moderation || !guild || !(channel instanceof TextChannel)) return;
    if (channel.name === config.channels.log || message.author.bot) return;
    if (message.createdTimestamp < now() - DAY || holdsPhrase(message.content)) return;
    const member = await guild.members.fetch(message.author.id).catch(() => null);
    if (!member || moderation.isExempt(member)) return;

    const users = await reaction.users.fetch();
    const ids = [...users.keys()].filter((id) => id !== member.id);
    if (ids.length === 0) return;
    const flags = [...(await guild.members.fetch({ user: ids })).values()].filter(
      (one) => !one.user.bot && !moderation.isHeld(one),
    );
    if (flags.length < FLAGS && !flags.some((one) => moderation.mayUndo(one))) return;

    const before = await channel.messages.fetch({ before: message.id, limit: EARLIER });
    const earlier = [...before.values()].reverse().map((one) => ({
      author: one.member?.displayName ?? one.author.displayName,
      text: one.content.slice(0, 1000),
    }));
    await this.judge(
      message,
      channel,
      member,
      earlier.filter(({ text }) => !holdsPhrase(text)),
    );
  }

  private async isToMe(message: Message): Promise<boolean> {
    const me = this.client.user;
    if (!me) return false;
    if (message.mentions.users.has(me.id)) return true;
    // Discord gives a bot a role of its own name, and offers both after an "@".
    if (message.mentions.roles.some((role) => role.tags?.botId === me.id)) return true;
    if (!message.reference?.messageId) return false;
    const other = await message.fetchReference().catch(() => null);
    return other?.author.id === me.id;
  }

  private async maybeAnswer(
    message: Message,
    channel: TextChannel,
    member: GuildMember,
    earlier: Said[],
  ) {
    const { config, store, thinker, now } = this.parts;
    const addressed = await this.isToMe(message);
    const open =
      channel.name === config.channels.help &&
      !message.reference &&
      message.mentions.users.size === 0 &&
      message.content.trim() !== "";
    if (!addressed && !open) return;

    const reply = async (content: string) => {
      await message.reply({ content: fit(content), failIfNotExists: false });
    };
    const refuse = async (content: string) => {
      store.count(now(), { questions: 1, refusals: 1 });
      await reply(content);
    };

    const asked = this.asked.get(member.id) ?? { times: [], told: false };
    asked.times = asked.times.filter((time) => time > now() - HOUR);
    if (asked.times.length < PER_PERSON) asked.told = false;
    this.asked.set(member.id, asked);
    const [first] = asked.times;
    if (asked.times.length >= PER_PERSON && first !== undefined) {
      // Once is enough, or the line itself would fill the channel.
      if (asked.told) return;
      asked.told = true;
      await refuse(tooMany(Math.max(1, Math.ceil((first + HOUR - now()) / 60_000))));
      return;
    }
    const time = now();
    asked.times.push(time);
    const giveBack = () => asked.times.splice(asked.times.indexOf(time), 1);

    try {
      const answer = await thinker.answer({
        text: message.cleanContent.slice(0, 2000),
        earlier,
        addressed,
        live: await this.live(message.content),
      });
      if (answer.kind === "silent") {
        giveBack();
        return;
      }
      store.count(now(), { questions: 1, refusals: answer.kind === "refusal" ? 1 : 0 });
      // The model must never repeat a phrase, whatever it was told, nor say
      // what the scam patterns catch. Its links go to the project alone (Q91).
      const kept = ownLinksOnly(answer.text);
      const text =
        holdsPhrase(answer.text) || this.parts.patterns.match(kept) ? TROUBLE : kept;
      await reply(text);
      store.answered(message.id, channel.id, text, now());
      const own = { author: "Scarecrow bot", text: text.slice(0, 1000) };
      this.heard.set(
        channel.id,
        [...(this.heard.get(channel.id) ?? []), own].slice(-EARLIER),
      );
    } catch (error) {
      if (error instanceof Spent) {
        // Nobody asked for an answer here, so nobody misses one.
        if (addressed || /\?/.test(message.content)) await refuse(SPENT);
        return;
      }
      console.error(`no answer: ${error}`);
      giveBack();
      if (addressed) await reply(TROUBLE);
    }
  }

  /** The Barn's numbers for a question, as the commands would show them. */
  async live(question: string): Promise<string> {
    const { barn } = this.parts;
    if (!this.parts.config.started) return `${NOT_STARTED}\n\n${this.commands.release()}`;
    try {
      const status: Status = await barn.status();
      const addresses = question.match(/\btscrw1[a-z0-9]{20,100}\b/gi) ?? [];
      const ids = question.match(/\b[0-9a-f]{64}\b/gi) ?? [];
      const heights = [
        ...question.matchAll(/\b(?:block|height)\s+#?(\d[\d,]{0,11})/gi),
      ].map((match) => match[1] ?? "");
      const looks = [
        ...addresses.map((address) => this.commands.address(address)),
        ...[...ids, ...heights].map((block) => this.commands.block(block)),
      ].slice(0, 3);
      return [
        `Time: ${new Date(this.parts.now()).toISOString().slice(0, 16)} UTC`,
        await this.commands.status(),
        `Average time between blocks in the last day: ${status.average_block_time === null ? "not known" : `${Math.round(status.average_block_time)} seconds`}`,
        this.commands.release(),
        ...(await Promise.all(looks)),
      ].join("\n\n");
    } catch (error) {
      if (!(error instanceof Away)) throw error;
      return `The Barn does not answer, so there is no live data about the chain.\n\n${this.commands.release()}`;
    }
  }
}
