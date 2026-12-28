import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { isBooleanIntMismatchError, toIsoStringOrNull } from "@/lib/db/legacy-schema";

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

function recentArticlesSql(publishedPredicate: "is_published = 1" | "is_published IS TRUE"): string {
  return `SELECT id, title, source_name, category, published_at, url
         FROM market_intel_articles
         WHERE ${publishedPredicate}
         ORDER BY published_at IS NULL, published_at DESC, id
         LIMIT ?`;
}

function categoryCountsSql(publishedPredicate: "is_published = 1" | "is_published IS TRUE"): string {
  return `SELECT category, CAST(COUNT(*) AS INTEGER) AS count
         FROM market_intel_articles
         WHERE ${publishedPredicate}
         GROUP BY category
         ORDER BY count DESC, category`;
}

/** Newest published articles from `market_intel_articles`. */
export async function queryRecentIntelArticles(limit = 10): Promise<IntelArticleRow[]> {
  const db = await getD1();
  try {
    let results: Array<Record<string, unknown>>;
    try {
      ({ results } = await db
        .prepare(recentArticlesSql("is_published = 1"))
        .bind(limit)
        .all<Record<string, unknown>>());
    } catch (error) {
      if (!isBooleanIntMismatchError(error)) throw error;
      console.warn("Konative market_intel_articles.is_published is boolean; retrying with IS TRUE");
      ({ results } = await db
        .prepare(recentArticlesSql("is_published IS TRUE"))
        .bind(limit)
        .all<Record<string, unknown>>());
    }
    return (results ?? []).map((row) => ({
      id: String(row.id),
      title: String(row.title),
      source_name: row.source_name == null ? null : String(row.source_name),
      category: String(row.category),
      published_at: toIsoStringOrNull(row.published_at),
      url: row.url == null ? null : String(row.url),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryRecentIntelArticles", error);
  }
}

/** Published-article counts per category, largest first. */
export async function queryIntelArticleCategoryCounts(): Promise<IntelCategoryCount[]> {
  const db = await getD1();
  try {
    let results: Array<{ category: string; count: number | string }>;
    try {
      ({ results } = await db
        .prepare(categoryCountsSql("is_published = 1"))
        .all<{ category: string; count: number | string }>());
    } catch (error) {
      if (!isBooleanIntMismatchError(error)) throw error;
      console.warn("Konative market_intel_articles.is_published is boolean; retrying category counts with IS TRUE");
      ({ results } = await db
        .prepare(categoryCountsSql("is_published IS TRUE"))
        .all<{ category: string; count: number | string }>());
    }
    return (results ?? []).map((row) => ({
      category: row.category,
      count: toCount(row.count),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryIntelArticleCategoryCounts", error);
  }
}
