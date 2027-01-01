// A Discord of its own on this machine: one server, its gateway and as much of
// the web API as the bot uses. The bot's own library talks to it.
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { type WebSocket, WebSocketServer } from "ws";

const EPOCH = 1_420_070_400_000n;
let serial = 0n;
/** An ID, which holds a time, as Discord makes them. */
export const idAt = (time: number) => {
  serial += 1n;
  return String(((BigInt(Math.floor(time)) - EPOCH) << 22n) | (serial & 0x3fffffn));
};

const OLD = Date.parse("2024-01-01T00:00:00Z");
export const SERVER = idAt(OLD);
const BOT = idAt(OLD);
export const OWNER = idAt(OLD);

/** What the bot's role allows: see `NEEDED` in src/bot.ts. */
const PERMISSIONS =
  (1n << 1n) | // kick
  (1n << 10n) | // view
  (1n << 11n) | // send
  (1n << 13n) | // manage messages
  (1n << 14n) | // embed links
  (1n << 16n) | // read history
  (1n << 28n) | // manage roles
  (1n << 31n) | // commands
  (1n << 40n); // timeouts

export interface Sent {
  id: string;
  channel: string;
  content: string;
  reply?: string;
  embed?: string;
  allowed?: { parse?: string[]; roles?: string[]; users?: string[] };
}

interface Member {
  id: string;
  name: string;
  roles: string[];
  timeout: string | null;
}

interface Written {
  id: string;
  channel: string;
  author: string;
  content: string;
  [field: string]: unknown;
}

export class Discord {
  readonly sent: Sent[] = [];
  readonly kicked: string[] = [];
  readonly deleted: string[] = [];
  /** The addresses that the bot's requests and its gateway came from. */
  readonly from = new Set<string>();
  /** Every request that would change something, for the test of the trial. */
  readonly changes: string[] = [];
  readonly answers = new Map<string, string>();
  /** The answers given at once, with what they were told to Discord to be. */
  readonly replies = new Map<string, { content: string; flags: number }>();
  readonly pinned: string[] = [];
  /** What a channel takes away from everyone, the bot too. */
  readonly denied = new Map<string, bigint>();
  readonly members = new Map<string, Member>();
  readonly messages = new Map<string, Written>();
  /** Who put a flag on which message. */
  private readonly flags = new Map<string, string[]>();
  /** "Allow anyone to @mention this role", for Helper. */
  helperMentionable = true;
  /** Somebody who hears the alerts and never writes. */
  readonly quietHelper: string;
  readonly roles = new Map<
    string,
    { id: string; permissions: bigint; position: number }
  >();
  readonly channels = new Map<string, string>();
  commands: { name: string }[] = [];
  /** The next timeouts and kicks fail, as when a role is too high. */
  refuses = false;
  /** Members whose roles Discord will not change. */
  readonly stuck = new Set<string>();
  private socket: WebSocket | undefined;
  private sequence = 0;
  private close: () => Promise<void> = async () => {};
  base = "";

  constructor(extra: bigint = 0n) {
    const role = (name: string, position: number, permissions = 0n) =>
      this.roles.set(name, { id: idAt(OLD), permissions, position });
    this.roles.set("@everyone", { id: SERVER, permissions: 0n, position: 0 });
    role("Newcomer", 1);
    role("Scarecrow bot", 2, PERMISSIONS | extra);
    role("Helper", 3);
    for (const name of [
      "rules",
      "general",
      "off-topic",
      "wallet-and-node-help",
      "network-status",
      "appeals",
      "mod-log",
      "mining",
      "weekly-letter",
    ]) {
      this.channels.set(name, idAt(OLD));
    }
    this.member("the Farmer", [], OWNER);
    this.member("Scarecrow", ["Scarecrow bot"], BOT);
    this.quietHelper = this.member("Hilda", ["Helper"]);
  }

  private member(name: string, roles: string[], id = idAt(OLD)): string {
    this.members.set(id, {
      id,
      name,
      roles: roles.map((role) => this.role(role)),
      timeout: null,
    });
    return id;
  }

  role(name: string): string {
    const found = this.roles.get(name);
    if (!found) throw new Error(`no role ${name}`);
    return found.id;
  }

  channel(name: string): string {
    const found = this.channels.get(name);
    if (!found) throw new Error(`no channel ${name}`);
    return found;
  }

  /** Somebody who is there before the bot. */
  add(name: string, ...roles: string[]): string {
    return this.member(name, roles);
  }

  private user(id: string) {
    const name = this.members.get(id)?.name ?? "gone";
    return {
      id,
      username: name.toLowerCase().replace(/\W/g, "."),
      global_name: name,
      discriminator: "0",
      avatar: null,
      bot: id === BOT,
    };
  }

  private view(member: Member) {
    return {
      user: this.user(member.id),
      nick: null,
      roles: member.roles,
      joined_at: new Date(OLD).toISOString(),
      deaf: false,
      mute: false,
      flags: 0,
      communication_disabled_until: member.timeout,
    };
  }

  private messageView(message: Written) {
    const { channel, author, ...rest } = message;
    return {
      type: 0,
      tts: false,
      mention_everyone: false,
      mentions: [],
      mention_roles: [],
      attachments: [],
      embeds: [],
      pinned: false,
      edited_timestamp: null,
      timestamp: new Date().toISOString(),
      ...rest,
      channel_id: channel,
      author: this.user(author),
    };
  }

  private send(data: object) {
    this.socket?.send(JSON.stringify(data));
  }

  private event(t: string, d: object) {
    this.sequence += 1;
    this.send({ op: 0, s: this.sequence, t, d });
  }

  /** A new member joins. The account was made at `created`. */
  join(name: string, created = OLD): string {
    const id = this.member(name, [], idAt(created));
    const member = this.members.get(id) as Member;
    this.event("GUILD_MEMBER_ADD", { guild_id: SERVER, ...this.view(member) });
    return id;
  }

  /** Somebody writes a message. `to` makes it a reply. */
  write(author: string, channel: string, content: string, to?: string): string {
    const id = idAt(Date.now());
    const mentions = [...content.matchAll(/<@(\d+)>/g)].map(
      (match) => match[1] as string,
    );
    const target = to === undefined ? undefined : this.messages.get(to);
    const message: Written = {
      id,
      channel: this.channel(channel),
      author,
      content,
      type: target ? 19 : 0,
      mention_roles: [...content.matchAll(/<@&(\d+)>/g)].map((match) => match[1]),
      ...(target
        ? {
            message_reference: {
              message_id: to,
              channel_id: target.channel,
              guild_id: SERVER,
            },
          }
        : {}),
    };
    this.messages.set(id, message);
    this.event("MESSAGE_CREATE", {
      ...this.messageView(message),
      guild_id: SERVER,
      mentions: [...new Set(mentions)].map((one) => this.user(one)),
      member: { ...this.view(this.members.get(author) as Member), user: undefined },
    });
    return id;
  }

  flag(member: string, id: string, emoji = "🚩") {
    if (emoji === "🚩") this.flags.set(id, [...(this.flags.get(id) ?? []), member]);
    this.event("MESSAGE_REACTION_ADD", {
      user_id: member,
      channel_id: this.messages.get(id)?.channel,
      message_id: id,
      guild_id: SERVER,
      member: this.view(this.members.get(member) as Member),
      emoji: { id: null, name: emoji },
      burst: false,
      type: 0,
    });
  }

  edit(id: string, content: string) {
    const message = this.messages.get(id) as Written;
    message.content = content;
    this.event("MESSAGE_UPDATE", { ...this.messageView(message), guild_id: SERVER });
  }

  /** Somebody uses a slash command. Returns the key of its answer in `answers`. */
  command(member: string, name: string, options: Record<string, string | number> = {}) {
    return this.interaction(member, 2, {
      id: idAt(OLD),
      name,
      type: 1,
      options: Object.entries(options).map(([key, value]) => ({
        name: key,
        type: typeof value === "number" ? 4 : 3,
        value,
      })),
    });
  }

  /** Somebody presses the button `name` of a message. */
  press(member: string, message: string, name: string) {
    const data = { component_type: 2, custom_id: name };
    return this.interaction(member, 3, data, this.messages.get(message));
  }

  private interaction(member: string, type: number, data: object, on?: Written) {
    const token = `token-${idAt(Date.now())}`;
    this.event("INTERACTION_CREATE", {
      id: idAt(Date.now()),
      application_id: BOT,
      type,
      token,
      ...(on ? { message: this.messageView(on) } : {}),
      version: 1,
      guild_id: SERVER,
      channel_id: this.channel("general"),
      channel: { id: this.channel("general"), type: 0 },
      member: { ...this.view(this.members.get(member) as Member), permissions: "0" },
      data,
      locale: "en-US",
      entitlements: [],
      authorizing_integration_owners: {},
      context: 0,
      attachment_size_limit: 10_000_000,
    });
    return token;
  }

  private guild() {
    return {
      id: SERVER,
      name: "Scarecrow",
      owner_id: OWNER,
      unavailable: false,
      icon: null,
      features: [],
      emojis: [],
      stickers: [],
      verification_level: 1,
      default_message_notifications: 1,
      explicit_content_filter: 0,
      mfa_level: 0,
      premium_tier: 0,
      nsfw_level: 0,
      system_channel_flags: 0,
      preferred_locale: "en-US",
      afk_timeout: 300,
      member_count: this.members.size,
      roles: this.roleViews(),
    };
  }

  private roleViews = () =>
    [...this.roles].map(([name, { id, permissions, position }]) => ({
      id,
      name,
      permissions: String(permissions),
      position,
      color: 0,
      colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
      hoist: false,
      managed: false,
      mentionable: name === "Helper" && this.helperMentionable,
      ...(name === "Scarecrow bot" ? { tags: { bot_id: BOT } } : {}),
      flags: 0,
    }));

  private channelViews = () =>
    [...this.channels].map(([name, id], position) => ({
      id,
      name,
      type: 0,
      guild_id: SERVER,
      position,
      permission_overwrites: this.denied.has(name)
        ? [{ id: SERVER, type: 0, allow: "0", deny: String(this.denied.get(name)) }]
        : [],
      nsfw: false,
      parent_id: null,
    }));

  private hears(socket: WebSocket) {
    this.socket = socket;
    this.sequence = 0;
    this.send({ op: 10, d: { heartbeat_interval: 40_000 } });
    socket.on("message", (data) => {
      const { op, d } = JSON.parse(String(data));
      if (op === 1) this.send({ op: 11 });
      if (op === 2) {
        this.event("READY", {
          v: 10,
          user: this.user(BOT),
          guilds: [{ id: SERVER, unavailable: true }],
          session_id: "session",
          resume_gateway_url: this.base.replace("http", "ws").replace("/api", ""),
          application: { id: BOT, flags: 0 },
        });
        this.event("GUILD_CREATE", {
          ...this.guild(),
          joined_at: new Date(OLD).toISOString(),
          large: false,
          channels: this.channelViews(),
          members: [...this.members.values()].map((member) => this.view(member)),
          threads: [],
          presences: [],
          voice_states: [],
          stage_instances: [],
          guild_scheduled_events: [],
          soundboard_sounds: [],
        });
      }
      if (op === 8) {
        this.event("GUILD_MEMBERS_CHUNK", {
          guild_id: SERVER,
          members: [...this.members.values()]
            .filter(({ id }) => !d.user_ids || [d.user_ids].flat().includes(id))
            .map((member) => this.view(member)),
          chunk_index: 0,
          chunk_count: 1,
          nonce: d.nonce,
        });
      }
    });
  }

  /** The web API: what it answers, and its HTTP status. */
  private route(
    method: string,
    path: string,
    body: Record<string, unknown>,
    query: URLSearchParams,
  ): [number, unknown] {
    const at = (pattern: RegExp) => pattern.exec(path);
    const gone: [number, unknown] = [404, { code: 10_000, message: "Unknown" }];
    let match: RegExpExecArray | null;
    if (path === "/gateway/bot") {
      const url = this.base.replace("http", "ws").replace("/api", "");
      const limit = { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 };
      return [200, { url, shards: 1, session_start_limit: limit }];
    }
    if (method !== "GET") this.changes.push(`${method} ${path}`);
    if (at(/^\/guilds\/\d+$/)) return [200, this.guild()];
    if (at(/^\/guilds\/\d+\/channels$/)) return [200, this.channelViews()];
    if (at(/^\/guilds\/\d+\/roles$/)) return [200, this.roleViews()];
    if (at(/^\/applications\/\d+\/guilds\/\d+\/commands$/)) {
      this.commands = body as unknown as { name: string }[];
      return [
        200,
        this.commands.map((command) => ({
          id: idAt(OLD),
          application_id: BOT,
          guild_id: SERVER,
          type: 1,
          version: idAt(OLD),
          default_member_permissions: null,
          ...command,
        })),
      ];
    }
    match = at(/^\/channels\/(\d+)\/messages$/);
    if (match) {
      const channel = match[1] as string;
      if (method === "GET") {
        const until = BigInt(query.get("before") ?? "9999999999999999999");
        const found = [...this.messages.values()].filter(
          (one) => one.channel === channel && BigInt(one.id) < until,
        );
        return [200, found.reverse().map((one) => this.messageView(one))];
      }
      const id = idAt(Date.now());
      const content = String(body.content);
      const reference = body.message_reference as { message_id: string } | undefined;
      const embeds = (body.embeds ?? []) as { description: string }[];
      const components = body.components ?? [];
      this.messages.set(id, { id, channel, author: BOT, content, embeds, components });
      const [name] = [...this.channels].find(([, one]) => one === channel) ?? ["?"];
      this.sent.push({
        id,
        channel: name,
        content,
        ...(reference ? { reply: reference.message_id } : {}),
        ...(embeds[0] ? { embed: embeds[0].description } : {}),
        allowed: body.allowed_mentions as Sent["allowed"],
      });
      const view = this.messageView(this.messages.get(id) as Written);
      this.event("MESSAGE_CREATE", { ...view, guild_id: SERVER });
      return [200, view];
    }
    match = at(/^\/channels\/\d+\/messages\/pins\/(\d+)$/);
    if (match) {
      this.pinned.push(match[1] as string);
      return [204, null];
    }
    match = at(/^\/channels\/\d+\/messages\/(\d+)\/reactions\/🚩$/);
    if (match) {
      return [200, (this.flags.get(match[1] as string) ?? []).map((id) => this.user(id))];
    }
    match = at(/^\/channels\/\d+\/messages\/(\d+)$/);
    if (match) {
      const id = match[1] as string;
      const message = this.messages.get(id);
      if (!message) return gone;
      if (method === "GET") return [200, this.messageView(message)];
      this.messages.delete(id);
      this.deleted.push(id);
      return [204, null];
    }
    match = at(/^\/guilds\/\d+\/members\/(\d+)$/);
    if (match) {
      const id = match[1] as string;
      const member = this.members.get(id);
      if (!member) return gone;
      if (method === "GET") return [200, this.view(member)];
      if (this.refuses) return [403, { code: 50_013, message: "Missing Permissions" }];
      if (method === "DELETE") {
        this.members.delete(id);
        this.kicked.push(id);
        this.event("GUILD_MEMBER_REMOVE", { guild_id: SERVER, user: this.user(id) });
        return [204, null];
      }
      member.timeout = (body.communication_disabled_until as string | null) ?? null;
      return [200, this.view(member)];
    }
    match = at(/^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/);
    if (match) {
      const member = this.members.get(match[1] as string);
      if (!member) return gone;
      if (this.stuck.has(match[1] as string)) return [403, { code: 50_013 }];
      const role = match[2] as string;
      member.roles = member.roles.filter((one) => one !== role);
      if (method === "PUT") member.roles.push(role);
      this.event("GUILD_MEMBER_UPDATE", { guild_id: SERVER, ...this.view(member) });
      return [204, null];
    }
    match = at(/^\/interactions\/\d+\/([^/]+)\/callback$/);
    if (match) {
      const data = body.data as { content?: string; flags?: number } | undefined;
      if (body.type === 4) {
        this.replies.set(match[1] as string, {
          content: data?.content ?? "",
          flags: data?.flags ?? 0,
        });
      }
      return [204, null];
    }
    match = at(/^\/webhooks\/\d+\/([^/]+)\/messages\/@original$/);
    if (match) {
      this.answers.set(match[1] as string, String(body.content));
      const message = { id: idAt(OLD), channel: this.channel("general"), author: BOT };
      return [200, this.messageView({ ...message, content: String(body.content) })];
    }
    return [500, { message: `the test's Discord has no ${method} ${path}` }];
  }

  async start(host = "127.0.0.1") {
    const server = createServer(async (request: IncomingMessage, response) => {
      this.from.add(request.socket.remoteAddress ?? "");
      let text = "";
      for await (const part of request) text += part;
      const url = new URL(request.url ?? "", "http://discord");
      const path = decodeURIComponent(url.pathname).replace("/api/v10", "");
      const body = text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : {};
      const [status, answer] = this.route(
        request.method ?? "GET",
        path,
        body,
        url.searchParams,
      );
      if (status === 500) console.error(answer);
      response.writeHead(
        status,
        answer === null ? {} : { "content-type": "application/json" },
      );
      response.end(answer === null ? undefined : JSON.stringify(answer));
    });
    const sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => {
      this.from.add(request.socket.remoteAddress ?? "");
      this.hears(socket);
    });
    server.listen(0, host);
    await once(server, "listening");
    this.base = `http://${host}:${(server.address() as AddressInfo).port}/api`;
    this.close = async () => {
      for (const socket of sockets.clients) socket.terminate();
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    };
  }

  stop = () => this.close();

  get bot() {
    return BOT;
  }

  timedOut(id: string): string | null {
    return this.members.get(id)?.timeout ?? null;
  }

  isHeld(id: string): boolean {
    return this.members.get(id)?.roles.includes(this.role("Newcomer")) ?? false;
  }

  in(channel: string): string[] {
    return this.sent
      .filter((one) => one.channel === channel)
      .map(({ content }) => content);
  }
}
