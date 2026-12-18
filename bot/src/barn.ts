// Reads chain data from the Barn's API on this machine. The bot talks to no
// node.

export interface Warning {
  cause: "part" | "surge";
  level: "notice" | "warning" | "alert";
  started_at: number;
  ended_at: number | null;
  peak: number;
  miner: string | null;
}

export interface Standing extends Warning {
  value: number | null;
}

/** A cause the Barn cannot measure yet, and why. */
export interface NotMeasured {
  cause: "part" | "surge";
  says: string;
}

export interface Reorganization {
  time: number;
  depth: number;
  fork_height: number;
  lost_block: string;
  new_block: string;
}

export interface Status {
  height: number;
  block: string;
  hashrate: number | null;
  average_block_time: number | null;
  miners_last_day: number;
  issued: string;
  treasury_balance: string | null;
  block_difficulty: string | null;
  share_difficulty: string | null;
  warning: Standing | null;
  not_measured?: NotMeasured[];
}

export interface Block {
  height: number;
  id: string;
  timestamp: number;
  miner: string;
  transactions: unknown[];
  reward: string;
  fees: string;
  confirmations: number;
  payouts: { miner: string; amount: string }[];
}

export interface Address {
  address: string;
  balance: string | null;
  locked: { amount: string; unlocks_at_height: number }[] | null;
  window: { shares: number; part: number | null };
}

export interface Warnings {
  level: string | null;
  standing: Standing[];
  not_measured?: NotMeasured[];
  history: Warning[];
  reorganizations: Reorganization[];
}

/** The Barn is away, or cannot answer. */
export class Away extends Error {}

export class Barn {
  private readonly base: string;

  constructor(base: string) {
    this.base = base;
  }

  /** What the API says, or null if there is no such thing. */
  private async get<Answer>(path: string): Promise<Answer | null> {
    let response: Response;
    try {
      response = await fetch(`${this.base}/api/${path}`, {
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new Away(`the Barn does not answer: ${error}`);
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Away(`the Barn answers ${response.status}`);
    return (await response.json()) as Answer;
  }

  private async must<Answer>(path: string): Promise<Answer> {
    const answer = await this.get<Answer>(path);
    if (answer === null) throw new Away(`the Barn has no ${path}`);
    return answer;
  }

  status = () => this.must<Status>("status");
  warnings = () => this.must<Warnings>("warnings");
  block = (reference: string) =>
    this.get<Block>(`block/${encodeURIComponent(reference)}`);
  address = (address: string) =>
    this.get<Address>(`address/${encodeURIComponent(address)}`);
  transaction = (id: string) =>
    this.get<Record<string, unknown>>(`transaction/${encodeURIComponent(id)}`);
}
