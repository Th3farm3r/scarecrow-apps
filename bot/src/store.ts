// What the bot remembers across restarts. It never holds the text of a
// message that somebody wrote.
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS days (
  day TEXT PRIMARY KEY,
  spent REAL NOT NULL DEFAULT 0,
  judged REAL NOT NULL DEFAULT 0,
  questions INTEGER NOT NULL DEFAULT 0,
  refusals INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS answers (
  message TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  answer TEXT NOT NULL,
  time INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  time INTEGER NOT NULL,
  kind TEXT NOT NULL,
  member TEXT,
  layer TEXT NOT NULL,
  trial INTEGER NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0,
  -- Where the message was, and the entry in the log that has its text.
  channel TEXT,
  entry TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS newcomers (
  member TEXT PRIMARY KEY,
  until INTEGER NOT NULL,
  held INTEGER NOT NULL,
  wrote INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`;

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** Records are kept this long. */
const KEEP = 30 * DAY;

export type ActionKind = "warn" | "delete" | "timeout" | "kick" | "hold" | "raid";
/** What took the decision: a fixed rule, or the AI's judgement. */
export type Layer = "rules" | "judgement";

export interface Action {
  id: number;
  time: number;
  kind: ActionKind;
  member: string | null;
  layer: Layer;
  trial: number;
  undone: number;
  channel: string | null;
  entry: string | null;
}

export interface Day {
  day: string;
  spent: number;
  judged: number;
  questions: number;
  refusals: number;
}

export interface Newcomer {
  member: string;
  until: number;
  held: number;
  wrote: number;
}

export const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL; ${SCHEMA}`);
  }

  close() {
    this.db.close();
  }

  private all<Row>(sql: string, ...values: (string | number | null)[]): Row[] {
    return this.db.prepare(sql).all(...values) as Row[];
  }

  private run(sql: string, ...values: (string | number | null)[]) {
    return this.db.prepare(sql).run(...values);
  }

  day(time: number): Day {
    const day = dayOf(time);
    const [row] = this.all<Day>("SELECT * FROM days WHERE day = ?", day);
    return row ?? { day, spent: 0, judged: 0, questions: 0, refusals: 0 };
  }

  days(from: string, before: string): Day[] {
    return this.all(
      "SELECT * FROM days WHERE day >= ? AND day < ? ORDER BY day",
      from,
      before,
    );
  }

  /** Adds to the counts of a day. */
  count(time: number, add: Partial<Omit<Day, "day">>) {
    const day = dayOf(time);
    this.run("INSERT OR IGNORE INTO days (day) VALUES (?)", day);
    for (const name of ["spent", "judged", "questions", "refusals"] as const) {
      const more = add[name];
      if (more)
        this.run(`UPDATE days SET ${name} = ${name} + ? WHERE day = ?`, more, day);
    }
  }

  answered(message: string, channel: string, answer: string, time: number) {
    this.run(
      "INSERT OR REPLACE INTO answers VALUES (?, ?, ?, ?)",
      message,
      channel,
      answer,
      time,
    );
  }

  /** The answer given to a message, if it is still kept. */
  answerTo(message: string): string | undefined {
    return this.all<{ answer: string }>(
      "SELECT answer FROM answers WHERE message = ?",
      message,
    )[0]?.answer;
  }

  act(action: Pick<Action, "time" | "kind" | "member" | "layer"> & { trial: boolean }) {
    const { lastInsertRowid } = this.run(
      "INSERT INTO actions (time, kind, member, layer, trial) VALUES (?, ?, ?, ?, ?)",
      action.time,
      action.kind,
      action.member,
      action.layer,
      Number(action.trial),
    );
    return Number(lastInsertRowid);
  }

  action(id: number): Action | undefined {
    return this.all<Action>("SELECT * FROM actions WHERE id = ?", id)[0];
  }

  /** Remembers which entry of the log has the text of a deleted message. */
  deleted(id: number, channel: string, entry: string) {
    this.run(
      "UPDATE actions SET channel = ?, entry = ? WHERE id = ?",
      channel,
      entry,
      id,
    );
  }

  undo(id: number) {
    this.run("UPDATE actions SET undone = 1 WHERE id = ?", id);
  }

  /** Forgets an action that Discord refused, so that it counts for nothing. */
  drop(id: number) {
    this.run("DELETE FROM actions WHERE id = ?", id);
  }

  /** The actions since `from` that nobody undid. A trial's count apart. */
  actions(from: number, trial: boolean, member?: string): Action[] {
    const only = member === undefined ? "" : "AND member = ?";
    return this.all(
      `SELECT * FROM actions WHERE time > ? AND trial = ? AND undone = 0 ${only} ORDER BY id`,
      from,
      Number(trial),
      ...(member === undefined ? [] : [member]),
    );
  }

  arrived(member: string, until: number, held: boolean) {
    this.run(
      "INSERT OR REPLACE INTO newcomers (member, until, held) VALUES (?, ?, ?)",
      member,
      until,
      Number(held),
    );
  }

  newcomer(member: string): Newcomer | undefined {
    return this.all<Newcomer>("SELECT * FROM newcomers WHERE member = ?", member)[0];
  }

  wrote(member: string) {
    this.run("UPDATE newcomers SET wrote = 1 WHERE member = ?", member);
  }

  /** The members whose time as a newcomer is over, and who still are held. */
  due(time: number): Newcomer[] {
    return this.all("SELECT * FROM newcomers WHERE held = 1 AND until <= ?", time);
  }

  released(member: string) {
    this.run("UPDATE newcomers SET held = 0 WHERE member = ?", member);
  }

  fact(name: string): string | undefined {
    return this.all<{ value: string }>("SELECT value FROM facts WHERE name = ?", name)[0]
      ?.value;
  }

  setFact(name: string, value: string) {
    this.run("INSERT OR REPLACE INTO facts VALUES (?, ?)", name, value);
  }

  /** Forgets every answer given, with the message it answered. */
  forgetAnswers() {
    this.run("DELETE FROM answers");
  }

  dropFact(name: string) {
    this.run("DELETE FROM facts WHERE name = ?", name);
  }

  clean(time: number) {
    for (const table of ["answers", "actions"]) {
      this.run(`DELETE FROM ${table} WHERE time < ?`, time - KEEP);
    }
    this.run("DELETE FROM newcomers WHERE held = 0 AND until < ?", time - KEEP);
    this.run("DELETE FROM days WHERE day < ?", dayOf(time - 400 * DAY));
  }
}
