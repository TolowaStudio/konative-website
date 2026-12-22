import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import {
  isMissingColumnError,
  readRelationColumns,
  toBooleanFlag,
  toIsoStringOrNull,
  toNullableNumber,
} from "@/lib/db/legacy-schema";

export interface FeedSourceRow {
  id: string;
  name: string;
  url: string;
  lane: string | null;
  is_active: number | boolean;
  last_fetched_at: string | null;
}

/** Dashboard-compatible feed row (legacy column names). */
export interface FeedSourceDashboardRow {
  id: string;
  name: string;
  source_type: string;
  last_fetched_at: string | null;
  /** Null when the underlying table does not track error_count ("unknown", never fabricated 0). */
  error_count: number | null;
  is_active: boolean;
}

const SOURCE_TYPE_COLUMNS = ["lane", "source_type", "category"] as const;
const OPTIONAL_COLUMNS = ["url", "is_active", "last_fetched_at", "error_count"] as const;

export async function queryFeedSources(): Promise<FeedSourceDashboardRow[]> {
  const db = await getD1();
  try {
    let results: Array<Record<string, unknown>>;
    let sourceTypeCol: (typeof SOURCE_TYPE_COLUMNS)[number] = "lane";
    let hasErrorCount = false;

    try {
      ({ results } = await db
        .prepare(
          `SELECT id, name, url, lane, is_active, last_fetched_at
           FROM feed_sources
           ORDER BY name`,
        )
        .all<Record<string, unknown>>());
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      const columns = await readRelationColumns(db, "feed_sources");
      const resolvedSourceType = SOURCE_TYPE_COLUMNS.find((c) => columns.has(c));
      if (!columns.has("id") || !columns.has("name") || !resolvedSourceType) {
        throw error;
      }
      sourceTypeCol = resolvedSourceType;
      hasErrorCount = columns.has("error_count");
      const selectCols: string[] = ["id", "name", sourceTypeCol];
      for (const col of OPTIONAL_COLUMNS) {
        if (columns.has(col)) selectCols.push(col);
      }
      console.warn("Konative feed_sources uses legacy column names", {
        sourceTypeCol,
        hasErrorCount,
      });
      ({ results } = await db
        .prepare(
          `SELECT ${selectCols.join(", ")}
           FROM feed_sources
           ORDER BY name`,
        )
        .all<Record<string, unknown>>());
    }

    return (results ?? []).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      source_type:
        typeof row[sourceTypeCol] === "string" && row[sourceTypeCol]
          ? (row[sourceTypeCol] as string)
          : "rss",
      last_fetched_at: toIsoStringOrNull(row.last_fetched_at),
      error_count: hasErrorCount ? toNullableNumber(row.error_count) : null,
      is_active: toBooleanFlag(row.is_active),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryFeedSources", error);
  }
}
