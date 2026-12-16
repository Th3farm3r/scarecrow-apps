// The live event stream. One watcher looks at the database for all who listen,
// and tells them what is new.

import { dataVersion, look, type View } from "./database";
import type { Level } from "./warnings";

export type Event =
  | {
      type: "share";
      id: string;
      height: number;
      timestamp: number;
      miner: string;
      block_height: number | null;
    }
  | { type: "block"; id: string; height: number; timestamp: number }
  | {
      type: "warning";
      /** False when it cleared. */
      raised: boolean;
      cause: "part" | "surge";
      level: Level;
      /** The highest value: a part of 1, or times the day's average. */
      peak: number;
      miner: string | null;
      time: number;
    }
  | { type: "reorganization"; depth: number; time: number; fork_height: number };

interface ShareRow {
  id: string;
  height: number;
  timestamp: number;
  miner: string;
  block_height: number | null;
}

interface WarningRow {
  cause: "part" | "surge";
  level: Level;
  peak: number;
  miner: string | null;
  started_at: number;
  ended_at: number | null;
}

/** What the watcher saw last. */
interface Seen {
  /** The IDs of the last shares, by height. */
  shares: Map<number, string>;
  standing: Map<string, WarningRow>;
  reorganization: number;
}

const LOOK_EVERY = 1000;
const SHARES = 60;

function recentShares(view: View): ShareRow[] {
  return view
    .all<ShareRow>(
      `SELECT shares.id, chain_height AS height, shares.timestamp, miner,
          blocks.height AS block_height
       FROM shares LEFT JOIN blocks USING (id) WHERE uncle_index IS NULL
       ORDER BY chain_height DESC LIMIT ?`,
      SHARES,
    )
    .reverse();
}

const warningKey = (warning: WarningRow) => `${warning.cause} ${warning.level}`;

const latestWarnings = (view: View) =>
  view.all<WarningRow>(
    `SELECT cause, level, peak / 1000000.0 AS peak, miner, MAX(started_at) AS started_at,
        ended_at FROM warnings GROUP BY cause, level`,
  );

const latestReorganization = (view: View) =>
  view.one<{ id: number }>("SELECT COALESCE(MAX(id), 0) AS id FROM reorganizations")
    ?.id ?? 0;

/** What is new since `seen`. Without it nothing is, and the look is a start. */
export function news(
  view: View,
  seen: Seen | undefined,
): { seen: Seen; events: Event[] } {
  const shares = recentShares(view);
  const latest = latestWarnings(view);
  const standing = new Map(
    latest.filter((row) => row.ended_at === null).map((row) => [warningKey(row), row]),
  );
  const events: Event[] = [];
  if (seen) {
    for (const share of shares) {
      if (seen.shares.get(share.height) === share.id) continue;
      events.push({ type: "share", ...share });
      if (share.block_height !== null) {
        const { id, timestamp } = share;
        events.push({ type: "block", id, height: share.block_height, timestamp });
      }
    }
    events.push(
      ...view.all<Event>(
        `SELECT 'reorganization' AS type, depth, time, fork_height FROM reorganizations
         WHERE id > ? ORDER BY id`,
        seen.reorganization,
      ),
    );
    const now = shares.at(-1)?.timestamp ?? 0;
    const tell = (warning: WarningRow, raised: boolean, time: number) => {
      const { cause, level, peak, miner } = warning;
      events.push({ type: "warning", raised, cause, level, peak, miner, time });
    };
    for (const [key, before] of seen.standing) {
      if (standing.has(key)) continue;
      const cleared = latest.find(
        (row) => warningKey(row) === key && row.started_at === before.started_at,
      );
      // It is gone without an end if the share that raised it was undone.
      tell(cleared ?? before, false, cleared?.ended_at ?? now);
    }
    for (const [key, warning] of standing) {
      if (!seen.standing.has(key)) tell(warning, true, warning.started_at);
    }
  }
  return {
    seen: {
      shares: new Map(shares.map((share) => [share.height, share.id])),
      standing,
      reorganization: latestReorganization(view),
    },
    events,
  };
}

type Listener = (event: Event) => void;

class Watcher {
  private readonly listeners = new Set<Listener>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private version: number | undefined;
  private seen: Seen | undefined;

  /** Calls `listener` with every event until the returned function is called. */
  listen(listener: Listener): () => void {
    this.listeners.add(listener);
    if (!this.timer) {
      this.look();
      this.timer = setInterval(() => this.look(), LOOK_EVERY);
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size > 0) return;
      clearInterval(this.timer);
      this.timer = undefined;
      this.version = undefined;
      this.seen = undefined;
    };
  }

  private look() {
    try {
      const version = dataVersion();
      if (version === this.version) return;
      const found = look((view) => news(view, this.seen));
      this.version = version;
      this.seen = found.seen;
      for (const event of found.events) {
        for (const listener of this.listeners) listener(event);
      }
    } catch {
      // No records yet, or a rebuild. The next look may find some.
    }
  }
}

// One for the whole server, also when its parts are loaded separately.
const shared = globalThis as typeof globalThis & { barnWatcher?: Watcher };
shared.barnWatcher ??= new Watcher();
export const watcher = shared.barnWatcher;
