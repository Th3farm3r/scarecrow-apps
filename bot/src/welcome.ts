// The tour for new members: `/start`, and a button in the channel of the rules
// (Q102). Only whoever asks sees it, and it is never a private message.
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  escapeMarkdown,
  PermissionFlagsBits,
  type TextChannel,
} from "discord.js";
import type { Store } from "./store.ts";

/** The button's name to Discord. A message that has it is the tour's. */
export const TOUR = "start";

/** What stands above the button. */
export const TOUR_POST =
  "**New here?** Press the button for a short tour. Only you will see it.";

/**
 * The text of welcome.md for one member: `{name}` is how the server shows them,
 * and `#rules` becomes a mention if `channels` knows a channel of that name.
 */
export function welcome(
  text: string,
  name: string,
  channels: ReadonlyMap<string, string>,
): string {
  return text
    .trim()
    .replace(/#([a-z0-9-]+)/g, (whole, channel: string) => {
      const id = channels.get(channel);
      return id === undefined ? whole : `<#${id}>`;
    })
    .replaceAll("{name}", () => escapeMarkdown(name));
}

/** What the bot may not do in a channel, said once in the log for the Farmer. */
const cannotPost = (channel: string) =>
  `I may not write in #${channel}, so the button "Show me around" is not there. Allow me "Send Messages" in that channel alone, and I post it within 10 minutes. \`/start\` works without it.`;
const cannotPin = (channel: string) =>
  `The button "Show me around" is in #${channel}. I may not pin it: please pin it yourself, or allow me "Pin Messages" in that channel alone before I post it.`;

/**
 * Posts the button once and pins it. Its message is remembered, and looked for
 * if the memory was lost, so there is never a second one, even if somebody
 * deleted the first. What it may not do it says once.
 */
export async function postTour(
  channel: TextChannel,
  store: Store,
  tell: (text: string) => Promise<unknown>,
): Promise<void> {
  if (store.fact("tour") !== undefined) return;
  const me = channel.guild.members.me ?? (await channel.guild.members.fetchMe());
  const may = channel.permissionsFor(me);
  const once = async (name: string, text: string) => {
    if (store.fact(name) !== undefined) return;
    await tell(text);
    store.setFact(name, "said");
  };

  const messages = await channel.messages.fetch({ limit: 50 });
  const there = messages.find(
    (message) =>
      message.author.id === me.id &&
      message.components.some(
        (row) =>
          "components" in row &&
          row.components.some((part) => "customId" in part && part.customId === TOUR),
      ),
  );
  if (there) {
    store.setFact("tour", there.id);
    return;
  }
  if (!may.has(PermissionFlagsBits.SendMessages)) {
    await once("tour_no_post", cannotPost(channel.name));
    return;
  }
  const button = new ButtonBuilder()
    .setCustomId(TOUR)
    .setLabel("Show me around")
    .setStyle(ButtonStyle.Primary);
  const post = await channel.send({
    content: TOUR_POST,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
  });
  store.setFact("tour", post.id);
  if (may.has(PermissionFlagsBits.PinMessages)) await post.pin();
  else await once("tour_no_pin", cannotPin(channel.name));
}
