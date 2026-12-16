// The Barn's database, opened to read only. The indexer is the one who writes.

import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/** One look at the database: everything read through it is of one moment. */
export interface View {
  all<Row>(query: string, ...values: SQLInputValue[]): Row[];
  one<Row>(query: string, ...values: SQLInputValue[]): Row | undefined;
}

/** The indexer has not written the first block yet. */
export class NoRecords extends Error {
  override name = "NoRecords";
}

let open: DatabaseSync | undefined;

function connect(): DatabaseSync {
  if (!open) {
    const path = process.env.BARN_DATABASE;
    if (!path) throw new Error("BARN_DATABASE must name the indexer's database");
    try {
      open = new DatabaseSync(path, { readOnly: true, timeout: 2000 });
    } catch {
      throw new NoRecords();
    }
  }
  return open;
}

/**
 * Reads with `read`, which must not wait for anything: the indexer may write at
 * any time, and what one page shows must belong together.
 */
export function look<Result>(read: (view: View) => Result): Result {
  const database = connect();
  const view: View = {
    all: <Row>(query: string, ...values: SQLInputValue[]) =>
      database.prepare(query).all(...values) as Row[],
    one: <Row>(query: string, ...values: SQLInputValue[]) =>
      database.prepare(query).get(...values) as Row | undefined,
  };
  database.exec("BEGIN");
  try {
    const tables = view.one("SELECT 1 FROM sqlite_schema WHERE name = 'measures'");
    if (!tables || !view.one("SELECT 1 FROM measures LIMIT 1")) throw new NoRecords();
    return read(view);
  } finally {
    database.exec("COMMIT");
  }
}

/** A number that changes whenever the indexer has written something. */
export function dataVersion(): number {
  const row = connect().prepare("PRAGMA data_version").get() as { data_version: number };
  return row.data_version;
}
