// The hashrate warnings as the indexer raised and cleared them.

import { look, type View } from "./database";

export const LEVELS = ["notice", "warning", "alert"] as const;
export type Level = (typeof LEVELS)[number];

export interface Warning {
  /** One miner's part of the payout window, or a surge of hashrate. */
  cause: "part" | "surge";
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

function standing(view: View): Standing[] {
  const now = view.one<{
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
