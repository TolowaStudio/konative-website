/**
 * Intel database access for the seed / ingest scripts (KON-6).
 *
 * Scripts write to the same Postgres the site reads (`DATABASE_URI`), through the
 * site's own pool. There is no second client and no per-script connection setup.
 *
 * Rows travel as one JSON parameter and Postgres coerces every value to the target
 * column's type (`json_populate_recordset` in, `row_to_json` out). So a script can hand
 * over plain objects for jsonb, text[], numeric, timestamptz or PostGIS WKT columns, and
 * reads give back real numbers and ISO strings, not node-postgres' numeric strings.
 *
 * Every function throws on failure. Table and column names are checked as plain
 * identifiers; `onConflict` and `sql` are raw SQL and must be constants in the calling
 * script, never input.
 */
import { closePostgresPool, getPostgresPool } from "../../src/lib/db/postgres";

type Row = Record<string, unknown>;
export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number | null }> };

const BATCH_SIZE = 200;

function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error(`Not a plain SQL identifier: ${name}`);
  return `"${name}"`;
}

/** Every key used by any row, so a key missing from one row is written as NULL there. */
function columnsOf(rows: readonly object[]): string[] {
  return [...new Set(rows.flatMap((row) => Object.keys(row)))];
}

async function insertBatch(db: Queryable, table: string, rows: readonly object[], conflictClause = ""): Promise<Row[]> {
  const columns = columnsOf(rows).map(ident).join(", ");
  const { rows: written } = await db.query(
    `INSERT INTO ${ident(table)} AS t (${columns}) ` +
      `SELECT ${columns} FROM json_populate_recordset(null::${ident(table)}, $1::json) ` +
      `${conflictClause} RETURNING row_to_json(t) AS row`,
    [JSON.stringify(rows)],
  );
  return (written as { row: Row }[]).map(({ row }) => row);
}

function batches<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += BATCH_SIZE) out.push(rows.slice(i, i + BATCH_SIZE));
  return out;
}

export async function inTransaction<T>(work: (db: Queryable) => Promise<T>): Promise<T> {
  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Join the caller's transaction, or run in one of its own. */
function within<T>(db: Queryable | undefined, work: (db: Queryable) => Promise<T>): Promise<T> {
  return db ? work(db) : inTransaction(work);
}

/** Run a read. Each result row is the JSON form of the query's row. */
export async function selectRows<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await getPostgresPool().query(`SELECT row_to_json(q) AS row FROM (${sql}) q`, params);
  return (rows as { row: T }[]).map(({ row }) => row);
}

/** Insert all rows, or none if any is rejected. Returns the stored rows. */
export async function insertRows(table: string, rows: readonly object[]): Promise<Row[]> {
  return inTransaction(async (db) => {
    const written: Row[] = [];
    for (const batch of batches(rows)) written.push(...(await insertBatch(db, table, batch)));
    return written;
  });
}

/**
 * Insert rows, resolving duplicates on `onConflict` (a unique index's column list).
 * Existing rows are updated, or left alone with `ignoreDuplicates`. All or nothing.
 * Returns the rows actually written, so ignored duplicates are not counted.
 */
export async function upsertRows(
  table: string,
  rows: readonly object[],
  { onConflict, ignoreDuplicates = false, db }: { onConflict: string; ignoreDuplicates?: boolean; db?: Queryable },
): Promise<Row[]> {
  return within(db, async (db) => {
    const written: Row[] = [];
    for (const batch of batches(rows)) {
      const action = ignoreDuplicates
        ? "DO NOTHING"
        : `DO UPDATE SET ${columnsOf(batch).map((c) => `${ident(c)} = EXCLUDED.${ident(c)}`).join(", ")}`;
      written.push(...(await insertBatch(db, table, batch, `ON CONFLICT (${onConflict}) ${action}`)));
    }
    return written;
  });
}

/**
 * Full refresh: swap a table's contents for `rows` in one transaction. A failed load keeps
 * the old rows, so /api/v1/health never sees a half-loaded table. Refuses an empty
 * `rows`: an upstream outage must not wipe the table. Pass `db` to join a transaction.
 */
export async function replaceAllRows(table: string, rows: readonly object[], db?: Queryable): Promise<number> {
  if (rows.length === 0) throw new Error(`Refusing to replace ${table} with zero rows`);
  return within(db, async (db) => {
    await db.query(`DELETE FROM ${ident(table)}`);
    let written = 0;
    for (const batch of batches(rows)) written += (await insertBatch(db, table, batch)).length;
    return written;
  });
}

/** Set `values` on the rows whose `column` is one of `matches`. Returns the row count. */
export async function updateRows(
  table: string,
  values: object,
  { column, matches }: { column: string; matches: readonly unknown[] },
): Promise<number> {
  const columns = Object.keys(values).map(ident);
  const { rowCount } = await getPostgresPool().query(
    `UPDATE ${ident(table)} AS t SET ${columns.map((c) => `${c} = v.${c}`).join(", ")} ` +
      `FROM json_populate_record(null::${ident(table)}, $1::json) v ` +
      `WHERE t.${ident(column)}::text = ANY($2::text[])`,
    [JSON.stringify(values), matches.map(String)],
  );
  return rowCount ?? 0;
}

/** Record a finished ingest in the source registry (`key` / `record_count` columns). */
export async function recordIngest(
  source: { key: string; name: string; url?: string; notes?: string },
  recordCount: number,
  db?: Queryable,
): Promise<void> {
  await upsertRows(
    "data_sources",
    [{ ...source, last_ingested_at: new Date().toISOString(), record_count: recordCount }],
    { onConflict: "key", db },
  );
}

/** Exit early, before any slow download, when the database is not configured. */
export function requireDatabase(): void {
  if (process.env.DATABASE_URI?.trim()) return;
  console.error("ERROR: DATABASE_URI is required (the Postgres connection string the site uses).");
  process.exit(1);
}

/** Run a script's main(): close the pool so the process ends, and exit 1 on any failure. */
export async function runScript(main: () => Promise<void>): Promise<void> {
  try {
    await main();
  } catch (error) {
    console.error("Fatal:", error);
    process.exitCode = 1;
  } finally {
    await closePostgresPool();
  }
}
