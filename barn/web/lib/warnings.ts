// The hashrate warnings as the indexer raised and cleared them.

import { look, type View } from "./database";
import { NOT_MEASURED } from "./words";

export const LEVELS = ["notice", "warning", "alert"] as const;
export type Level = (typeof LEVELS)[number];

export type Cause = "part" | "surge";

export interface Warning {
  /** One miner's part of the payout window, or a surge of hashrate. */
  cause: Cause;
  level: Level;
  started_at: number;
  /** Null while it stands. */
  ended_at: number | null;
  /** The highest value so far: a part of 1, or times the day's average. */
  peak: number;
  /** Whose part that was. Null for a surge. */
  miner: string | null;
}

/** A warning that stands, with what is measured now. */
export interface Standing extends Warning {
  value: number | null;
  /** The miner with the largest part now. */
  now_miner: string | null;
  /** The hours the payout window covers, for a part. */
  window_hours: number | null;
}

const WARNINGS = `SELECT cause, level, started_at, ended_at, peak / 1000000.0 AS peak, miner
  FROM warnings`;

/** The strongest warnings first, and a miner's part before a surge. */
const STRONGEST = `ORDER BY CASE level WHEN 'alert' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
  cause`;

/** A cause that cannot be measured yet, and why, in a sentence. */
export interface NotMeasured {
  cause: Cause;
  says: string;
}

/** What was measured after the newest share. */
function measured(view: View) {
  return view.one<{
    part: number | null;
    surge: number | null;
    miner: string | null;
    hours: number | null;
  }>(
    `SELECT part / 1000000.0 AS part, surge / 1000000.0 AS surge, miner,
        (time - (SELECT time FROM measures AS first
           WHERE first.chain_height = measures.chain_height - 2159)) / 3600.0 AS hours
     FROM measures ORDER BY chain_height DESC LIMIT 1`,
  );
}

/**
 * The causes the indexer cannot measure yet: a miner's part until the payout
 * window is full, and a surge until there are 24 hours to compare the last
 * hour with. Until then no warning of theirs can stand, and none is a sign of
 * nothing.
 */
export function notMeasured(view: View): NotMeasured[] {
  const now = measured(view);
  return (["part", "surge"] as const)
    .filter((cause) => now?.[cause] == null)
    .map((cause) => ({ cause, says: NOT_MEASURED[cause] }));
}

function standing(view: View): Standing[] {
  const now = measured(view);
  return view
    .all<Warning>(`${WARNINGS} WHERE ended_at IS NULL ${STRONGEST}`)
    .map((warning) => ({
      ...warning,
      value: now?.[warning.cause] ?? null,
      now_miner: warning.cause === "part" ? (now?.miner ?? null) : null,
      window_hours: warning.cause === "part" ? (now?.hours ?? null) : null,
    }));
}

/** The strongest warning that stands. */
export function currentWarning(view: View): Standing | null {
  return standing(view)[0] ?? null;
}

export function warnings() {
  return look((view) => {
    const now = standing(view);
    return {
      /** The current level, or null if nothing stands. */
      level: now[0]?.level ?? null,
      standing: now,
      /** What cannot be measured yet, so that no warning says nothing. */
      not_measured: notMeasured(view),
      history: view.all<Warning>(
        `${WARNINGS} ORDER BY started_at DESC, cause, level LIMIT 200`,
      ),
      reorganizations: view.all<{
        time: number;
        depth: number;
        fork_height: number;
        lost_block: string;
        new_block: string;
      }>(
        `SELECT time, depth, fork_height, lost_block, new_block FROM reorganizations
         ORDER BY id DESC LIMIT 200`,
      ),
    };
  });
}
