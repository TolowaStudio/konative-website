import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";

export interface FeedSourceRow {
  id: string;
  name: string;
  url: string;
  lane: string | null;
  is_active: number;
  last_fetched_at: string | null;
}

/** Dashboard-compatible feed row (legacy column names). */
export interface FeedSourceDashboardRow {
  id: string;
  name: string;
  source_type: string;
  last_fetched_at: string | null;
  /** Not stored in D1/Cloud SQL (no column); null means "unknown", never "zero errors". */
  error_count: number | null;
  is_active: boolean;
}

export async function queryFeedSources(): Promise<FeedSourceDashboardRow[]> {
  const db = await getD1();
  try {
    const { results } = await db
      .prepare(
        `SELECT id, name, url, lane, is_active, last_fetched_at
         FROM feed_sources
         ORDER BY name`,
      )
      .all<FeedSourceRow>();

    return (results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      source_type: row.lane ?? "rss",
      last_fetched_at: row.last_fetched_at,
      error_count: null,
      is_active: row.is_active === 1,
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryFeedSources", error);
  }
}