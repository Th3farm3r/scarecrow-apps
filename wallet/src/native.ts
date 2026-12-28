// The whole of what the interface may ask of the native side. Amounts are text,
// in wisps: JavaScript rounds large numbers.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type NodeState =
  | "stopped"
  | "starting"
  | "alone"
  | "syncing"
  | "synced"
  | "failed";

export type NodeStatus = {
  state: NodeState;
  advice: string | null;
  version: string | null;
  height: number;
  block_time: number | null;
  /** While the node catches up: about how long it still needs. */
  seconds_left: number | null;
  read_to: number | null;
  peers: number;
  clock_warning: boolean;
  /** The network has moved on to rules this version does not know. */
  outdated: boolean;
  maybe_outdated: boolean;
  enough_memory_to_mine: boolean | null;
  own: boolean;
  data_dir: string;
  disk_use: number;
};

export type Unlock = {
  amount: string;
  unlocks_at_height: number;
  spendable_from: number;
};

export type Balance = {
  spendable: string;
  locked: string;
  waiting: string;
  unlocks: Unlock[];
};

export type Pause =
  | "no_wallet"
  | "node_not_ready"
  | "no_peers"
  | "syncing"
  | "outdated"
  | "on_battery"
  | "not_enough_memory"
  | "not_away";

export type Mining = {
  on: boolean;
  running: boolean;
  pause: Pause | null;
  error: string | null;
  address: string | null;
  threads: number;
  hash_rate: number;
  shares_found: number;
  blocks_found: number;
  /** The wallet's part of the next block, in millionths. */
  part: number;
  next_block_payout: string;
  paid_today: string;
  /** While the miner waits for the test network to start: when it begins. */
  begins_at: number | null;
  /** While the node's miner waits for the network after the start, why. */
  waits_for: "peers" | "catching_up" | "outdated" | null;
  /** The last search for the fastest number of threads. */
  trial: Trial | null;
};

/** A search for the fastest number of threads. It changes no setting. */
export type Trial = {
  tries: number[];
  /** The hashrate of each one tried so far. */
  rates: number[];
  busy: boolean;
  trouble: string | null;
};

export type Status = {
  wallet: "none" | "locked" | "unlocked";
  address: string | null;
  node: NodeStatus;
  balance: Balance | null;
  mining: Mining;
  /** Grows whenever the activity may have changed. */
  activity: number;
};

export type Settings = {
  theme: "dark" | "light";
  auto_lock_minutes: number;
  on_close: "ask" | "stop" | "keep";
  threads: number | null;
  pause_on_battery: boolean;
  own_node: { data_dir: string; rpc: string } | null;
  hide_amounts: boolean;
  back_up_after_changes: boolean;
  backup_folder: string | null;
  paper_checked: number | null;
  /** Set by the wallet alone: what is sent back is not taken. */
  restored_at?: number;
  /** What the desktop is told. */
  tell: Tell;
  /** Mining only while nobody uses the computer, where the system can tell. */
  only_when_away: boolean;
};

export type Tell = {
  straw_arrives: boolean;
  block_found: boolean;
  batch_unlocks: boolean;
  mining_stops: boolean;
  majority: boolean;
};

/** What became of a full copy of the keys. */
export type KeyCopy =
  | { kind: "saved"; path: string }
  | { kind: "in_cloud"; cloud: string };

export type BackupView = {
  folder: string;
  /** After a restore from the words, with backups from before in the folder. */
  held: boolean;
  /** Newest first. `opens` is null while the wallet is locked. */
  files: { name: string; path: string; made: number; opens: boolean | null }[];
  /** A change waits for the next unlock. */
  waiting: boolean;
  trouble: string | null;
  paper_checked: number | null;
  paper_due: boolean;
};

/** What a backup would bring back. */
export type BackupSummary = {
  made: number;
  addresses: number;
  labels: number;
  contacts: number;
  notes: number;
};

export type SettingsView = {
  settings: Settings;
  cores: number;
  tray: boolean;
  /** Whether the system can tell that nobody uses the computer. */
  away: boolean;
};
export type NewWords = { words: string[]; asked: number[] };
export type OwnAddress = { number: number; address: string; label: string };

export type Entry = {
  kind: "sent" | "received" | "mined";
  time: number;
  height: number | null;
  address: string | null;
  other: string | null;
  amount: string;
  fee: string;
  transaction: string | null;
  payouts: number;
  refused: string | null;
  note: string | null;
};

export type Review = {
  recipient: string;
  to_self: boolean;
  sent_before: boolean;
  from: string;
  amount: string;
  fee: string;
  total: string;
  left: string;
};

export type Page =
  | {
      page:
        | "barn"
        | "documentation"
        | "strawpaper"
        | "source"
        | "releases"
        | "node_source"
        | "node_releases"
        | "running_a_node"
        | "discord";
    }
  | { page: "transaction" | "address"; of: string }
  | { page: "block"; of: number };

export type Answer = "stop" | "keep" | "stay";

export type Peer = {
  id: string;
  address: string;
  outbound: boolean;
  seed: boolean;
  agent: string | null;
  /** Blocks behind or ahead of this node's best, once it has said. */
  behind: number | null;
  ahead: number | null;
  answer_ms: number | null;
  /** Bytes a second. */
  received_per_second: number;
  sent_per_second: number;
  /** Seconds. */
  connected_for: number;
  offences: number;
};
/** A refusal: `target` is an address, a network (`…/64`) or a peer ID. */
export type Ban = {
  target: string;
  kind: "address" | "network" | "peer";
  by_hand: boolean;
  ends_in: number;
};
export type Both = { received: number; sent: number };
export type TrafficBytes = {
  wire: Both;
  shares: Both;
  blocks: Both;
  transfers: Both;
  catch_up: Both;
};
/** A payout window: each miner's part of it, from 0 to 1. */
export type FieldWindow = {
  height: number;
  /** Unix seconds: the time of the share it ends at. */
  time: number;
  /** The expected hashes behind its shares. */
  work: number;
  parts: { address: string; part: number; yours: boolean }[];
};
/** A block, as the field shows it. */
export type Bale = {
  height: number;
  time: number;
  share_height: number;
  finder: string;
  yours: boolean;
  transfers: number;
  /** Wisps, if it paid this wallet. */
  paid_you: number | null;
};
export type Traffic = {
  now: Both;
  /** The last hour, a point every 10 seconds, in bytes a second. */
  hour: ({ time: number } & Both)[];
  /** Since this computer's midnight, or since the node started if later. */
  today: TrafficBytes;
  upload_limit: number | null;
};
export type Contact = { name: string; address: string };

type Trouble = {
  kind: "locked" | "wrong_passphrase" | "node" | "other";
  message: string;
};

function isTrouble(error: unknown): error is Trouble {
  return typeof error === "object" && error !== null && "message" in error;
}

/** What went wrong, in the native side's plain words. */
export const wordsOf = (error: unknown) =>
  isTrouble(error) ? error.message : `Something went wrong: ${String(error)}`;

export const isLocked = (error: unknown) => isTrouble(error) && error.kind === "locked";

/** This computer's distance from UTC now, in seconds. */
export const utcOffset = () => -new Date().getTimezoneOffset() * 60;

export const native = {
  status: () => invoke<Status>("status"),
  beginNewWallet: () => invoke<NewWords>("begin_new_wallet"),
  confirmWords: (words: string[]) => invoke<boolean>("confirm_words", { words }),
  cancelNewWallet: () => invoke<void>("cancel_new_wallet"),
  createWallet: (passphrase: string) => invoke<void>("create_wallet", { passphrase }),
  restoreWallet: (phrase: string, passphrase: string) =>
    invoke<void>("restore_wallet", { phrase, passphrase }),
  unlock: (passphrase: string) => invoke<void>("unlock", { passphrase }),
  lock: () => invoke<void>("lock"),
  inUse: () => invoke<void>("in_use"),
  changePassphrase: (old: string, now: string) =>
    invoke<void>("change_passphrase", { old, new: now }),
  recoveryPhrase: (passphrase: string) =>
    invoke<string[]>("recovery_phrase", { passphrase }),
  addresses: () => invoke<OwnAddress[]>("addresses"),
  newAddress: () => invoke<OwnAddress>("new_address"),
  setLabel: (number: number, label: string) =>
    invoke<void>("set_label", { number, label }),
  /** `offset` is this computer's distance from UTC in seconds, for its own days. */
  activity: (page: number, only: Entry["kind"] | null = null) =>
    invoke<{ entries: Entry[]; more: boolean }>("activity", {
      page,
      only,
      offset: utcOffset(),
    }),
  saveActivity: () => invoke<string>("save_activity", { offset: utcOffset() }),
  checkAddress: (address: string) => invoke<void>("check_address", { address }),
  reviewTransfer: (recipient: string, amount: string) =>
    invoke<Review>("review_transfer", { recipient, amount }),
  sendTransfer: (note: string) =>
    invoke<{ transaction: string; handed_over: boolean }>("send_transfer", { note }),
  setMining: (on: boolean) => invoke<void>("set_mining", { on }),
  findFastest: () => invoke<void>("find_fastest"),
  startWithComputer: () => invoke<boolean>("start_with_computer"),
  notificationsWork: () => invoke<boolean>("notifications_work"),
  setStartWithComputer: (on: boolean) =>
    invoke<boolean>("set_start_with_computer", { on }),
  hashRates: () => invoke<{ time: number; hash_rate: number }[]>("hash_rates"),
  settings: () => invoke<SettingsView>("settings"),
  changeSettings: (settings: Settings) => invoke<void>("change_settings", { settings }),
  restartNode: () => invoke<void>("restart_node"),
  nodeLog: () => invoke<string[]>("node_log"),
  peers: () => invoke<Peer[]>("peers"),
  disconnectPeer: (id: string) => invoke<void>("disconnect_peer", { id }),
  banPeer: (id: string) => invoke<void>("ban_peer", { id }),
  bans: () => invoke<Ban[]>("bans"),
  liftBan: (target: string) => invoke<void>("lift_ban", { target }),
  traffic: () => invoke<Traffic>("traffic", { offset: utcOffset() }),
  setUploadLimit: (limit: number | null) => invoke<void>("set_upload_limit", { limit }),
  /** Seconds of processor time the window's web content has used, where known. */
  webSeconds: () => invoke<{ seconds: number; processes: number } | null>("web_seconds"),
  fieldTip: () => invoke<{ share_height: number; block_height: number }>("field_tip"),
  fieldWindows: (heights: number[]) =>
    invoke<FieldWindow[]>("field_windows", { heights }),
  fieldBlocks: (from: number, to: number) => invoke<Bale[]>("field_blocks", { from, to }),
  contacts: () => invoke<Contact[]>("contacts"),
  keepContact: (contact: Contact) => invoke<void>("keep_contact", { contact }),
  forgetContact: (address: string) => invoke<void>("forget_contact", { address }),
  backupView: () => invoke<BackupView>("backup_view"),
  backUpNow: () => invoke<string | null>("back_up_now"),
  setBackupFolder: (folder: string) => invoke<void>("set_backup_folder", { folder }),
  peekBackup: (path: string) => invoke<BackupSummary>("peek_backup", { path }),
  restoreBackup: (path: string) => invoke<BackupSummary>("restore_backup", { path }),
  copyKeyFile: (folder: string, anyway: boolean) =>
    invoke<KeyCopy>("copy_key_file", { folder, anyway }),
  paperPlaces: () => invoke<number[]>("paper_places"),
  checkPaper: (words: string[]) =>
    invoke<{ right: boolean; places: number[] }>("check_paper", { words }),
  console: (line: string) => invoke<string>("console", { line, offset: utcOffset() }),
  about: () =>
    invoke<{ version: string; checksums: { file: string; sha256: string | null }[] }>(
      "about",
    ),
  checkForUpdates: () =>
    invoke<{ newest: string | null; is_newer: boolean }>("check_for_updates"),
  openPage: (page: Page) => invoke<void>("open_page", { page }),
  qrCode: (address: string) =>
    invoke<{ side: number; path: string }>("qr_code", { address }),
  answerClosing: (answer: Answer, remember: boolean) =>
    invoke<void>("answer_closing", { answer, remember }),
};

export const onStatus = (hear: (status: Status) => void) =>
  listen<Status>("status", ({ payload }) => hear(payload));
export const onClosing = (hear: (tray: boolean) => void) =>
  listen<{ tray: boolean }>("closing", ({ payload }) => hear(payload.tray));
