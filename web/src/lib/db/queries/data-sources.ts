import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";

/**
 * Column names the registry table has gone by. The checked-in schema (d1/ and db/migrations) uses
 * source_key / row_count / updated_at; the live Postgres registry predates that and still uses the original
 * key / record_count / last_ingested_at (the ingest scripts write those). Fixed allowlists only: these are the
 * sole identifiers ever placed in the SQL below.
 */
const COUNT_COLUMNS = ["row_count", "record_count"] as const;
const KEY_COLUMNS = ["source_key", "key"] as const;
const ORDER_COLUMNS = ["updated_at", "last_ingested_at"] as const;

function waterCountSql(count: string, key: string, order: string): string {
  return `SELECT ${count} AS count FROM data_sources
         WHERE ${key} IN ('usgs_water', 'water_sites', 'usgs-nwis', 'usgs_nwis')
            OR ${key} LIKE '%water%' OR ${key} LIKE '%nwis%'
         ORDER BY ${order} DESC NULLS LAST
         LIMIT 1`;
}

function isMissingColumn(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === "42703" || (typeof e?.message === "string" && /column .* does not exist/i.test(e.message));
}

/**
 * Water sites are not stored in D1; ingest scripts register counts on data_sources.
 * Health uses this instead of a live external count (fail-closed: no silent fallback).
 *
 * The registry's columns differ between the checked-in schema and the live Postgres table, so on a
 * "column does not exist" error (and only that) the table's real columns are read from information_schema
 * and the query is rebuilt from them. If the table fits neither naming, the error is rethrown: health
 * stays 503 rather than reporting a made-up count.
 */
export async function countIndexedWaterSites(): Promise<number> {
  const db = await getD1();
  try {
    let row: { count: number | string | null } | null;
    try {
      row = await db.prepare(waterCountSql("row_count", "source_key", "updated_at")).first<{ count: number | string | null }>();
    } catch (error) {
      if (!isMissingColumn(error)) throw error;
      const { results } = await db
        .prepare(
          `SELECT DISTINCT column_name FROM information_schema.columns
           WHERE table_name = 'data_sources' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
        )
        .all<{ column_name: string }>();
      const have = new Set(results.map((r) => r.column_name));
      const count = COUNT_COLUMNS.find((c) => have.has(c));
      const key = KEY_COLUMNS.find((c) => have.has(c));
      const order = ORDER_COLUMNS.find((c) => have.has(c));
      if (!count || !key || !order) throw error;
      console.warn("Konative data_sources uses non-standard column names", { count, key, order });
      row = await db.prepare(waterCountSql(count, key, order)).first<{ count: number | string | null }>();
    }
    return row?.count == null ? 0 : toCount(row.count);
  } catch (error) {
    return rethrowD1OperationFailure("countIndexedWaterSites", error);
  }
}
