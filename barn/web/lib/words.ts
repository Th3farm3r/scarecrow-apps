// Numbers, times and sentences, as a person reads them.

import type { Level, Standing, Warning } from "./warnings";

const WISPS = 100_000_000n;

/** An amount in straw, from wisps. Every place is kept, up to 8. */
export function straw(wisps: string): string {
  const amount = BigInt(wisps);
  const whole = (amount / WISPS).toLocaleString("en-US");
  const places = (amount % WISPS).toString().padStart(8, "0").replace(/0+$/, "");
  return places ? `${whole}.${places}` : whole;
}

export const count = (number: number | string) =>
  (typeof number === "string" ? BigInt(number) : number).toLocaleString("en-US");

export const percent = (part: number) => `${(part * 100).toFixed(1)}%`;

/** "1 share", "2 shares". */
export const many = (number: number, one: string, more = `${one}s`) =>
  `${count(number)} ${number === 1 ? one : more}`;

export function hashrate(perSecond: number): string {
  const units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s"];
  let value = perSecond;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(value < 10 ? 2 : 1)} ${units[unit]}`;
}

/** "2026-12-16 18:05 UTC" */
export function moment(time: number, seconds = false): string {
  const text = new Date(time * 1000).toISOString().replace("T", " ");
  return `${text.slice(0, seconds ? 19 : 16)} UTC`;
}

/** "45 seconds", "12 minutes", "3 hours", "2 days". */
export function span(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 120) return many(whole, "second");
  if (whole < 120 * 60) return many(Math.round(whole / 60), "minute");
  if (whole < 48 * 3600) return many(Math.round(whole / 3600), "hour");
  return many(Math.round(whole / 86_400), "day");
}

export const LEVEL_NAMES: Record<Level, string> = {
  notice: "Notice",
  warning: "Warning",
  alert: "Alert",
};

/** What was measured, since when, and what it means. */
export function standingWords(warning: Standing): {
  measured: string;
  since: string;
  means: string;
} {
  const since = `This ${warning.level} stands since ${moment(warning.started_at)}.`;
  const value = warning.value;
  if (warning.cause === "surge") {
    return {
      measured:
        value === null
          ? "The network's hashrate rose suddenly."
          : `The network's hashrate over the last hour is ${value.toFixed(1)} times its average over the 24 hours before.`,
      since,
      means:
        "New miners may have joined, or someone has brought hashrate in from elsewhere. A small network can be overpowered that way.",
    };
  }
  const hours = warning.window_hours;
  const lately = hours === null ? "lately" : `in the last ${span(hours * 3600)}`;
  return {
    measured:
      value === null
        ? "One miner has found a large part of the work."
        : `One miner has found ${percent(value)} of the work ${lately}.`,
    since,
    means:
      warning.level === "alert" && (value === null || value > 0.5)
        ? "This miner could rewrite recent blocks."
        : "A miner with more than half could rewrite recent blocks.",
  };
}

/** A warning of the history in a few words. */
export function peakWords(warning: Pick<Warning, "cause" | "peak">): string {
  return warning.cause === "part"
    ? `${percent(warning.peak)} of the payout window`
    : `${warning.peak.toFixed(1)} times the day's average`;
}
