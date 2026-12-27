// What the pages and the API show. Both call these functions, so they always
// say the same.
//
// Amounts are decimal strings of wisps, as the node writes them. Times are Unix
// seconds. "The last day" counts back from the newest share and not from this
// machine's clock, so it means the same wherever it is asked.

import { look, type View } from "./database";
import { getAccount, getInfo, getShareWindow, getTransaction, Refused } from "./node";
import { currentWarning, notMeasured, type Standing } from "./warnings";

const HOUR = 3600;
const DAY = 24 * HOUR;
export const PAGE = 50;

export interface BlockSummary {
  height: number;
  id: string;
  timestamp: number;
  miner: string;
  transactions: number;
  /** What the block issued and took in fees. */
  reward: string;
  fees: string;
}

export interface ShareSummary {
  id: string;
  height: number;
  timestamp: number;
  miner: string;
  uncles: number;
  /** The height of the block this share is, if it is one. */
  block_height: number | null;
}

const BLOCKS = `SELECT blocks.height, blocks.id, blocks.timestamp, shares.miner,
    (SELECT COUNT(*) FROM transactions WHERE block_height = blocks.height) AS transactions,
    CAST(blocks.reward AS TEXT) AS reward, CAST(blocks.fees AS TEXT) AS fees
  FROM blocks JOIN shares USING (id)`;

const SHARES = `SELECT shares.id, shares.chain_height AS height, shares.timestamp, shares.miner,
    (SELECT COUNT(*) FROM shares AS uncle WHERE uncle.chain_height = shares.chain_height
      AND uncle.uncle_index IS NOT NULL) AS uncles,
    blocks.height AS block_height
  FROM shares LEFT JOIN blocks USING (id) WHERE shares.uncle_index IS NULL`;

interface Tip {
  height: number;
  id: string;
  share_height: number;
  /** The time of the newest share. */
  time: number;
}

function tip(view: View): Tip {
  const row = view.one<Tip>(
    `SELECT blocks.height, blocks.id, measures.chain_height AS share_height, measures.time
     FROM (SELECT * FROM blocks ORDER BY height DESC LIMIT 1) AS blocks,
          (SELECT * FROM measures ORDER BY chain_height DESC LIMIT 1) AS measures`,
  );
  if (!row) throw new Error("the database has shares and no block");
  return row;
}

function latestBlocks(view: View, below: number, count: number): BlockSummary[] {
  return view.all<BlockSummary>(
    `${BLOCKS} WHERE blocks.height < ? ORDER BY blocks.height DESC LIMIT ?`,
    below,
    count,
  );
}

/** Hashes a second, estimated from the work found in the last hour. */
function hashrate(view: View, now: number): number | null {
  const row = view.one<{ work: number | null; since: number }>(
    `SELECT SUM(CAST(share_difficulty AS REAL)) AS work,
        (SELECT time FROM measures WHERE chain_height = 1) AS since
     FROM shares WHERE chain_height >
        (SELECT COALESCE(MAX(chain_height), 0) FROM measures WHERE time <= ?)`,
    now - HOUR,
  );
  if (!row?.work) return null;
  const seconds = Math.min(HOUR, now - row.since);
  return seconds > 0 ? Math.round(row.work / seconds) : null;
}

/** The average seconds between blocks over the last day. */
function averageBlockTime(view: View, now: number): number | null {
  const row = view.one<{ blocks: number; first: number; last: number }>(
    `SELECT COUNT(*) AS blocks, MIN(timestamp) AS first, MAX(timestamp) AS last
     FROM blocks WHERE height > 0 AND timestamp > ?`,
    now - DAY,
  );
  if (!row || row.blocks < 2) return null;
  return (row.last - row.first) / (row.blocks - 1);
}

function distinctMiners(view: View, now: number): number {
  const row = view.one<{ miners: number }>(
    `SELECT COUNT(DISTINCT miner) AS miners FROM shares WHERE chain_height >
        (SELECT COALESCE(MAX(chain_height), 0) FROM measures WHERE time <= ?)`,
    now - DAY,
  );
  return row?.miners ?? 0;
}

function treasuryAddress(view: View): string {
  return view.one<{ address: string }>("SELECT address FROM treasury")?.address ?? "";
}

export async function status() {
  const read = look((view) => {
    const now = tip(view);
    return {
      network: "testnet",
      height: now.height,
      block: now.id,
      share_height: now.share_height,
      last_share_at: now.time,
      hashrate: hashrate(view, now.time),
      average_block_time: averageBlockTime(view, now.time),
      miners_last_day: distinctMiners(view, now.time),
      // What is burned never comes into being.
      issued:
        view.one<{ sum: string }>(
          "SELECT CAST(COALESCE(SUM(reward - burned), 0) AS TEXT) AS sum FROM blocks",
        )?.sum ?? "0",
      burned_last_day:
        view.one<{ sum: string }>(
          `SELECT CAST(COALESCE(SUM(burned), 0) AS TEXT) AS sum FROM blocks
           WHERE timestamp > ?`,
          now.time - DAY,
        )?.sum ?? "0",
      treasury: treasuryAddress(view),
      warning: currentWarning(view),
      not_measured: notMeasured(view),
      latest_blocks: latestBlocks(view, now.height + 1, 10),
      latest_shares: view.all<ShareSummary>(
        `${SHARES} ORDER BY shares.chain_height DESC LIMIT 40`,
      ),
    };
  });
  const [info, account] = await Promise.all([getInfo(), getAccount(read.treasury)]);
  return {
    ...read,
    // The next block and share must meet these. Null while the node is away.
    block_difficulty: info?.block_difficulty ?? null,
    share_difficulty: info?.share_difficulty ?? null,
    node_syncing: info?.syncing ?? null,
    /** What the connected nodes say they run: nodes, and not hashrate. */
    peer_versions: info?.peer_versions ?? null,
    treasury_balance: account?.balance ?? null,
  };
}

/** Blocks below a height, newest first, a page at a time. */
export function blocks(below?: number) {
  return look((view) => {
    const from = below ?? tip(view).height + 1;
    const found = latestBlocks(view, from, PAGE);
    const last = found.at(-1)?.height ?? 0;
    return { blocks: found, next_below: last > 0 ? last : null };
  });
}

export function block(reference: string) {
  return look((view) => {
    const byHeight = /^\d{1,15}$/.test(reference);
    const row = view.one<
      BlockSummary & {
        share_height: number;
        treasury: string;
        /** What nobody receives, out of the reward and the fees. */
        burned: string;
        unlocks_at_height: number;
        previous: string;
        tx_root: string;
        state_root: string;
        block_difficulty: string;
        share_difficulty: string;
        nonce: string;
      }
    >(
      `SELECT summary.*, shares.chain_height AS share_height,
          CAST(blocks.treasury AS TEXT) AS treasury,
          CAST(blocks.burned AS TEXT) AS burned, blocks.unlocks_at_height,
          shares.prev_block AS previous, shares.tx_root, shares.state_root,
          shares.block_difficulty, shares.share_difficulty, shares.nonce
       FROM (${BLOCKS} WHERE ${byHeight ? "blocks.height" : "blocks.id"} = ?) AS summary
          JOIN blocks USING (id) JOIN shares USING (id)`,
      byHeight ? Number(reference) : reference.toLowerCase(),
    );
    if (!row) return null;
    return {
      ...row,
      confirmations: tip(view).height - row.height + 1,
      transactions: view.all<TransactionRow>(
        `${TRANSACTIONS} WHERE block_height = ? ORDER BY block_index`,
        row.height,
      ),
      payouts: view.all<{ miner: string; amount: string }>(
        `SELECT miner, CAST(amount AS TEXT) AS amount FROM payouts
         WHERE block_height = ? ORDER BY payouts.amount DESC, miner`,
        row.height,
      ),
      shares_around: view.all<ShareSummary>(
        `${SHARES} AND shares.chain_height BETWEEN ? AND ? ORDER BY shares.chain_height`,
        row.share_height - 6,
        row.share_height + 6,
      ),
    };
  });
}

interface TransactionRow {
  id: string;
  block_height: number;
  sender: string;
  recipient: string;
  amount: string;
  fee: string;
  nonce: number;
  size: number;
}

const TRANSACTIONS = `SELECT id, block_height, sender, recipient, CAST(amount AS TEXT) AS amount,
    CAST(fee AS TEXT) AS fee, nonce, size FROM transactions`;

export function share(id: string) {
  return look((view) => {
    const row = view.one<{
      id: string;
      share_height: number;
      chain_height: number;
      uncle_index: number | null;
      prev_share: string;
      miner: string;
      share_difficulty: string;
      timestamp: number;
      block_commitment: string;
      nonce: string;
      block_height: number;
      prev_block: string;
      tx_root: string;
      state_root: string;
      block_difficulty: string;
      became_block: number | null;
    }>(
      `SELECT shares.*, blocks.height AS became_block
       FROM shares LEFT JOIN blocks USING (id) WHERE shares.id = ?`,
      id.toLowerCase(),
    );
    if (!row) return null;
    const { chain_height, uncle_index, ...header } = row;
    const isUncle = uncle_index !== null;
    return {
      ...header,
      /** The share of the best chain that includes it, if it is an uncle. */
      uncle_of: isUncle
        ? (view.one<{ id: string }>(
            "SELECT id FROM shares WHERE chain_height = ? AND uncle_index IS NULL",
            chain_height,
          )?.id ?? null)
        : null,
      uncles: isUncle
        ? []
        : view.all<{ id: string; miner: string; share_height: number }>(
            `SELECT id, miner, share_height FROM shares
             WHERE chain_height = ? AND uncle_index IS NOT NULL ORDER BY uncle_index`,
            chain_height,
          ),
    };
  });
}

/** A transaction in a block, or one that waits in the node's pool. */
export async function transaction(id: string) {
  const found = look((view) => {
    const row = view.one<TransactionRow>(
      `${TRANSACTIONS} WHERE id = ?`,
      id.toLowerCase(),
    );
    return row && { ...row, confirmations: tip(view).height - row.block_height + 1 };
  });
  if (found) return { status: "block" as const, ...found };
  if (!/^[0-9a-f]{64}$/i.test(id)) return null;
  const waiting = await getTransaction(id.toLowerCase());
  if (waiting?.status !== "pool" || !waiting.transaction) return null;
  const { sender, recipient, amount, fee, nonce, size } = waiting.transaction;
  return {
    status: "pool" as const,
    id: waiting.transaction.id,
    block_height: null,
    sender,
    recipient,
    amount,
    fee,
    nonce,
    size,
    confirmations: 0,
  };
}

export const KINDS = {
  transfers: ["sent", "received"],
  payouts: ["payout"],
  unlocks: ["release"],
} as const;
export type Kind = keyof typeof KINDS;

export interface Activity {
  block_height: number;
  timestamp: number;
  kind: "sent" | "received" | "payout" | "release" | "treasury";
  amount: string;
  fee: string;
  transaction_id: string | null;
  counterparty: string | null;
}

/** An address, or null if the node says that it is none. */
export async function address(text: string, page = 1, kind?: Kind) {
  // Bech32 allows all capitals. The database has addresses in small letters.
  const lower = text.toLowerCase();
  if (!/^[a-z0-9]{20,120}$/.test(lower)) return null;
  let account: Awaited<ReturnType<typeof getAccount>>;
  try {
    account = await getAccount(lower);
  } catch (error) {
    if (error instanceof Refused) return null;
    throw error;
  }
  const window = await getShareWindow();
  const mine = window?.miners.find((miner) => miner.address === lower);
  return look((view) => {
    const now = tip(view);
    const kinds: readonly string[] | undefined = kind && KINDS[kind];
    const only = kinds ? `AND kind IN (${kinds.map(() => "?").join(", ")})` : "";
    const rows = view.all<Activity>(
      `SELECT activity.block_height, blocks.timestamp, kind, CAST(amount AS TEXT) AS amount,
          CAST(fee AS TEXT) AS fee, transaction_id, counterparty
       FROM activity JOIN blocks ON blocks.height = activity.block_height
       WHERE address = ? ${only}
       ORDER BY activity.block_height DESC, step DESC, block_index DESC LIMIT ? OFFSET ?`,
      lower,
      ...(kinds ?? []),
      PAGE + 1,
      (page - 1) * PAGE,
    );
    const shares = view.one<{ shares: number }>(
      "SELECT COUNT(*) AS shares FROM shares WHERE miner = ? AND chain_height > ?",
      lower,
      now.share_height - WINDOW,
    );
    return {
      address: lower,
      is_treasury: lower === treasuryAddress(view),
      // What the node says. Null while it is away.
      balance: account?.balance ?? null,
      locked: account?.locked ?? null,
      window: {
        shares: shares?.shares ?? 0,
        part: window ? ratio(mine?.weight ?? "0", window.total_weight) : null,
        next_block_payout: window ? (mine?.next_block_payout ?? "0") : null,
      },
      activity: rows.slice(0, PAGE),
      page,
      more: rows.length > PAGE,
    };
  });
}

/** Shares in the payout window, as the node's rules have it. */
export const WINDOW = 2160;

/** `part` of `whole`, from decimal strings that may pass what a number holds. */
function ratio(part: string, whole: string): number {
  const total = BigInt(whole);
  return total === 0n ? 0 : Number((BigInt(part) * 1_000_000n) / total) / 1_000_000;
}

/** How mining is spread. */
export async function field() {
  const window = await getShareWindow();
  return look((view) => {
    const now = tip(view);
    return {
      ends_at_share: window?.ends_at.height ?? null,
      // The miners of the payout window, the largest first.
      miners:
        window?.miners
          .map((miner) => ({
            address: miner.address,
            part: ratio(miner.weight, window.total_weight),
            next_block_payout: miner.next_block_payout,
          }))
          .sort((a, b) => b.part - a.part || (a.address < b.address ? -1 : 1)) ?? null,
      miners_last_day: distinctMiners(view, now.time),
      largest_over_time: largestOverTime(view, now),
    };
  });
}

/**
 * The largest miner's part over the last 30 days, at most 241 points. A number
 * given for a `?` reaches SQLite as a real one, and so divides without rounding:
 * the group must be made whole, or each share is a point of its own.
 */
function largestOverTime(view: View, now: Tip) {
  const since = now.time - 30 * DAY;
  return view
    .all<{ time: number; part: number }>(
      `SELECT MAX(time) AS time, MAX(part) AS part FROM measures, (
          SELECT MIN(time) AS first FROM measures WHERE part IS NOT NULL AND time > ?)
       WHERE part IS NOT NULL AND time > ?
       GROUP BY CAST((time - first) / MAX(60, (? - first) / 240) AS INTEGER) ORDER BY time`,
      since,
      since,
      now.time,
    )
    .map(({ time, part }) => ({ time, part: part / 1_000_000 }));
}

export async function treasury() {
  const read = look((view) => ({
    address: treasuryAddress(view),
    // By UTC day, the last 30 that had blocks, newest first.
    daily_income: view.all<{ day: string; blocks: number; amount: string }>(
      `SELECT date(timestamp, 'unixepoch') AS day, COUNT(*) AS blocks,
          CAST(SUM(treasury) AS TEXT) AS amount
       FROM blocks WHERE height > 0 GROUP BY day ORDER BY day DESC LIMIT 30`,
    ),
  }));
  const account = await getAccount(read.address);
  return { ...read, balance: account?.balance ?? null };
}

/** The path of the page for what was typed, or null if there is none. */
export async function search(text: string): Promise<string | null> {
  const query = text.trim().toLowerCase();
  if (/^[\d,]+$/.test(query)) {
    const height = query.replaceAll(",", "");
    return block(height) ? `/block/${Number(height)}` : null;
  }
  if (/^[0-9a-f]{64}$/.test(query)) {
    if (block(query)) return `/block/${query}`;
    if (share(query)) return `/share/${query}`;
    return (await transaction(query)) ? `/transaction/${query}` : null;
  }
  return (await address(query)) ? `/address/${query}` : null;
}

export type Status = Awaited<ReturnType<typeof status>>;
export type { Standing };
