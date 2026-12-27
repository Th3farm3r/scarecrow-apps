// The node the indexer follows, asked over its read-only RPC. Only the server
// does this: a browser never connects to the node.

export interface NodeInfo {
  block_difficulty: string;
  share_difficulty: string;
  peers: number;
  /** Peers by the version they say they run. An older node doesn't send it. */
  peer_versions?: Record<string, number>;
  syncing: boolean;
}

export interface Account {
  address: string;
  balance: string;
  nonce: number;
  locked: { amount: string; unlocks_at_height: number }[];
  at_height: number;
}

export interface ShareWindow {
  ends_at: { height: number; id: string };
  total_weight: string;
  miners: { address: string; weight: string; next_block_payout: string }[];
}

export interface PoolStatus {
  status: "pool" | "block" | "unknown";
  transaction: {
    id: string;
    sender: string;
    recipient: string;
    amount: string;
    fee: string;
    nonce: number;
    size: number;
  } | null;
}

/** The node answered that what was asked makes no sense to it. */
export class Refused extends Error {
  override name = "Refused";
}

/** The node's answer, or null if there is none: it may be restarting. */
async function ask<Result>(method: string, ...params: unknown[]): Promise<Result | null> {
  const address = process.env.BARN_NODE;
  if (!address) throw new Error("BARN_NODE must name the node's read-only RPC address");
  let answer: { result?: Result; error?: { message: string } };
  try {
    const response = await fetch(address, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    answer = await response.json();
  } catch {
    return null;
  }
  if (answer.error) throw new Refused(answer.error.message);
  return answer.result ?? null;
}

export const getInfo = () => ask<NodeInfo>("get_info");
export const getAccount = (address: string) => ask<Account>("get_account", address);
export const getShareWindow = () => ask<ShareWindow>("get_share_window");
export const getTransaction = (id: string) => ask<PoolStatus>("get_transaction", id);
