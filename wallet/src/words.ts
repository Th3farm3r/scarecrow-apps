// What the wallet says about its node, its miner and its amounts.

import { count, many, span, straw } from "@scarecrow/ui/words";
import type { NodeStatus, Pause, Status } from "./native";

/** The time between blocks, in seconds, that the network keeps to. */
const BLOCK_SECONDS = 120;

let hidden = false;

/**
 * Whether amounts show as dots. The wallet's state sets it from the settings
 * before each render. The digits are replaced, not blurred, and every hidden
 * amount looks the same, so not even its size shows.
 */
export const hideAmounts = (hide: boolean) => {
  hidden = hide;
};
export const amountsHidden = () => hidden;
const HIDDEN = "•••••";

/** An amount with all its places, or dots while amounts are hidden. */
export const amount = (wisps: string) => (hidden ? HIDDEN : straw(wisps));

/**
 * An amount for a glance: fewer places the more it is, and never rounded up.
 * Dots while amounts are hidden, unless `always`: what is being sent shows.
 */
export function brief(wisps: string, always = false): string {
  if (hidden && !always) return HIDDEN;
  const amount = BigInt(wisps);
  const places = amount >= 100_00000000n ? 2 : amount >= 1_00000000n ? 4 : 8;
  const step = 10n ** BigInt(8 - places);
  return straw(((amount / step) * step).toString());
}

/** A part in millionths, as a percentage. */
export function partOf(millionths: number): string {
  if (millionths === 0) return "0%";
  const part = millionths / 10_000;
  return part < 0.1 ? "under 0.1%" : `${part.toFixed(1)}%`;
}

export const secondsUntil = (height: number, now: number) =>
  Math.max(0, height - now) * BLOCK_SECONDS;

/** "9 h", for under a bar. */
export function shortSpan(seconds: number): string {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 48 * 3600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86_400)} d`;
}

export const weekday = (seconds: number) =>
  new Date(Date.now() + seconds * 1000).toLocaleDateString("en-US", { weekday: "short" });

const STATES: Record<NodeStatus["state"], string> = {
  stopped: "Node stopped",
  starting: "Node starting",
  alone: "Looking for peers",
  syncing: "Node catching up",
  synced: "Node synced",
  failed: "Node not running",
};
export const stateOf = (node: NodeStatus) =>
  node.outdated ? "Node outdated" : STATES[node.state];

/** What an outdated node says in its log (node Q170), word for word. */
export const OUTDATED =
  "The network has moved on to rules this version doesn't know. Get the newest release.";

/** What a node says that can't tell it for sure (node Q170), word for word. */
export const MAYBE_OUTDATED = "Your peers may run newer rules. Look for a new release.";

/** Under both, always: such a notice is what a scammer would wait for. */
export const OUTDATED_FROM =
  "Download it only from donotbuystraw.com, and check it with the verifier.";

/** The age of a time on the chain. A miner's clock can be ahead of ours. */
export const ageOf = (time: number) => Math.max(0, Date.now() / 1000 - time);

/** " About 40 minutes left.", once the node's pace can tell it. */
export function timeLeft(seconds: number | null): string {
  if (seconds === null) return "";
  if (seconds < 120) return " About a minute or two left.";
  return ` About ${span(seconds)} left.`;
}

/** How far the node and the wallet are, in plain words. Nothing once done. */
export function progress(status: Status): string | null {
  const { node } = status;
  // It can't go on, and the notice says so.
  if (node.outdated) return null;
  const age = node.block_time === null ? null : ageOf(node.block_time);
  if (node.state === "starting") return "The node is starting. This takes a moment.";
  if (node.state === "alone") {
    return "The node is looking for others on the network. This takes a minute or two.";
  }
  if (node.state === "syncing") {
    const from = age !== null && age > 600 ? `, from ${span(age)} ago` : "";
    return (
      `The node is fetching the chain and checking every block. It has block ` +
      `${count(node.height)}${from}.${timeLeft(node.seconds_left)} You can use the ` +
      "wallet meanwhile, but its balance is not complete yet."
    );
  }
  if (
    node.state === "synced" &&
    status.wallet !== "none" &&
    node.height > (node.read_to ?? 0) + 5
  ) {
    return (
      `The wallet is looking through the chain for your addresses. It is at block ` +
      `${count(node.read_to ?? 0)} of ${count(node.height)}.`
    );
  }
  return null;
}

/** Why the node's own miner waits for the network, as the pauses say it. */
export const NETWORK_WAITS: Record<"peers" | "catching_up" | "outdated", Pause> = {
  peers: "no_peers",
  catching_up: "syncing",
  outdated: "outdated",
};

/** Why a miner that is on does not compute: the wallet's own pause, or the
 * node's miner waiting for the network. */
export function pauseOf(mining: Status["mining"]): Pause | null {
  if (!mining.on || mining.error) return null;
  return mining.pause ?? (mining.waits_for ? NETWORK_WAITS[mining.waits_for] : null);
}

/** The short form, for Home. */
export const SHORT_PAUSES: Partial<Record<Pause, string>> = {
  no_peers: "Waiting for the network: no connection yet.",
  syncing: "Waiting for the network: catching up.",
  outdated: "It waits: this version is outdated.",
};

export const PAUSES: Record<Pause, string> = {
  no_wallet: "It waits for a wallet to pay to.",
  node_not_ready: "It waits for the node to run.",
  no_peers:
    "Waiting for the network: no connection yet. Check that this is the newest version.",
  syncing: "Waiting for the network: catching up. Mining begins by itself.",
  outdated: "It waits: this version is outdated, and what it mined would be lost.",
  on_battery: "It waits for mains power. Pause on battery is switched on.",
  not_enough_memory:
    "This computer does not have the free memory that it needs: about 2.5 GB.",
  not_away: "It waits until you're away: 5 minutes without mouse or keys.",
};

/** Bytes, as "7.2 MB". */
export function size(bytes: number): string {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** A day of payouts by this computer's clock: "today", "yesterday" or its date. */
export function dayOf(time: number): string {
  const midnight = (at: Date) => new Date(at).setHours(0, 0, 0, 0);
  const at = new Date(time * 1000);
  const days = Math.round((midnight(new Date()) - midnight(at)) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return at.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export const addressName = (own: { number: number; label: string }) =>
  own.label || `Address ${own.number}`;

export { count, many };
