import { NextResponse } from "next/server";
import { createClient as createSanity } from "@sanity/client";
import { mapDealForApi, queryFeedSources, queryInvestmentDeals } from "@/lib/db";

export const dynamic = "force-dynamic";

const sanity = createSanity({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID!,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
});

export async function GET() {
  try {
    const [feeds, dealsResult, articles, categoryRows] = await Promise.all([
      queryFeedSources(),
      queryInvestmentDeals({ limit: 100 }),
      sanity.fetch(
        `*[_type == "newsItem" && status == "published" && defined(publishedAt)]
         | order(publishedAt desc)[0...10]{
          "id": _id,
          title,
          "source_name": sourceName,
          "category": coalesce(contentType, "news"),
          "published_at": publishedAt,
          "url": url
        }`,
      ),
      sanity.fetch(
        `*[_type == "newsItem" && status == "published" && defined(publishedAt)]{
          "category": coalesce(contentType, "news")
        }`,
      ),
    ]);

    const counts: Record<string, number> = {};
    for (const row of categoryRows as Array<{ category: string }>) {
      counts[row.category] = (counts[row.category] ?? 0) + 1;
    }
    const categories = Object.entries(counts)
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count);

    return NextResponse.json({
      feeds,
      articles: articles ?? [],
      deals: dealsResult.deals.map(mapDealForApi),
      categories,
    });
  } catch (error) {
    console.error("Dashboard intel error:", error);
    return NextResponse.json({ error: "Dashboard data unavailable" }, { status: 503 });
  }
}