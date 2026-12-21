import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";

export interface IntelArticleRow {
  id: string;
  title: string;
  source_name: string | null;
  category: string;
  published_at: string | null;
  url: string | null;
}

export interface IntelCategoryCount {
  category: string;
  count: number;
}

/** Newest published articles from `market_intel_articles`. */
export async function queryRecentIntelArticles(limit = 10): Promise<IntelArticleRow[]> {
  const db = await getD1();
  try {
    const { results } = await db
      .prepare(
        `SELECT id, title, source_name, category, published_at, url
         FROM market_intel_articles
         WHERE is_published = 1
         ORDER BY published_at IS NULL, published_at DESC, id
         LIMIT ?`,
      )
      .bind(limit)
      .all<IntelArticleRow>();
    return results ?? [];
  } catch (error) {
    return rethrowD1OperationFailure("queryRecentIntelArticles", error);
  }
}

/** Published-article counts per category, largest first. */
export async function queryIntelArticleCategoryCounts(): Promise<IntelCategoryCount[]> {
  const db = await getD1();
  try {
    const { results } = await db
      .prepare(
        `SELECT category, CAST(COUNT(*) AS INTEGER) AS count
         FROM market_intel_articles
         WHERE is_published = 1
         GROUP BY category
         ORDER BY count DESC, category`,
      )
      .all<{ category: string; count: number | string }>();
    return (results ?? []).map((row) => ({
      category: row.category,
      count: toCount(row.count),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryIntelArticleCategoryCounts", error);
  }
}
