// Sentences, as a person reads them.

import { moment, percent, span } from "@scarecrow/ui/words";
import type { Cause, Level, Standing, Warning } from "./warnings";

export {
  count,
  hashrate,
  many,
  moment,
  percent,
  span,
  straw,
} from "@scarecrow/ui/words";

export const LEVEL_NAMES: Record<Level, string> = {
  notice: "Notice",
  warning: "Warning",
  alert: "Alert",
};

/** Why a cause cannot be measured yet. */
export const NOT_MEASURED: Record<Cause, string> = {
  part: "Not measured yet. The payout window fills about 6 hours after the network starts.",
  surge:
    "A surge is not measured yet. It compares the last hour with the 24 hours before, so it is measured from about 25 hours after the network starts.",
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
