/**
 * Real-SQL test database: better-sqlite3 behind the same D1-shaped interface the
 * query modules use, initialised from the repo's own d1/migrations/*.sql.
 *
 * Unlike a mocked `first()`/`all()`, this executes the actual SQL, so wrong joins,
 * missing columns, bad filters and COUNT semantics are caught.
 */
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { IntelDatabase, IntelPreparedStatement } from "../types";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../../../d1/migrations");

class SqliteStatement implements IntelPreparedStatement {
  constructor(
    private readonly db: Database.Database,
    private readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): SqliteStatement {
    return new SqliteStatement(this.db, this.sql, values);
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null;
  }

  async run(): Promise<{ meta: { changes: number } }> {
    const info = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: info.changes } };
  }
}

export interface SqliteTestDb extends IntelDatabase {
  raw: Database.Database;
  /** Insert rows (objects keyed by column) into a table. */
  insert(table: string, rows: Array<Record<string, unknown>>): void;
  close(): void;
}

/** A fresh in-memory database with every D1 migration applied and no rows. */
export function createEmptyIntelDb(): SqliteTestDb {
  const raw = new Database(":memory:");
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    raw.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  return {
    raw,
    prepare: (sql: string) => new SqliteStatement(raw, sql),
    insert(table, rows) {
      for (const row of rows) {
        const cols = Object.keys(row);
        raw
          .prepare(
            `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
          )
          .run(...cols.map((c) => row[c]));
      }
    },
    close: () => raw.close(),
  };
}
