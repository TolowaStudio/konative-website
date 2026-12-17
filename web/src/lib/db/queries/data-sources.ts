import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";

/**
 * Water sites are not stored in D1; ingest scripts register counts on data_sources.
 * Health uses this instead of a live external count (fail-closed: no silent fallback).
 */
export async function countIndexedWaterSites(): Promise<number> {
  const db = await getD1();
  try {
    const row = await db
      .prepare(
        `SELECT row_count AS count FROM data_sources
         WHERE source_key IN ('usgs_water', 'water_sites', 'usgs-nwis')
            OR source_key LIKE '%water%'
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .first<{ count: number | string | null }>();
    return row?.count == null ? 0 : toCount(row.count);
  } catch (error) {
    return rethrowD1OperationFailure("countIndexedWaterSites", error);
  }
}