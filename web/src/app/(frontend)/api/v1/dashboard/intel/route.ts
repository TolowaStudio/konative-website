import { NextResponse } from "next/server";
import {
  mapDealForApi,
  queryAllInvestmentDeals,
  queryFeedSources,
  queryIntelArticleCategoryCounts,
  queryRecentIntelArticles,
} from "@/lib/db";

export const dynamic = "force-dynamic";

/** Dashboard intel: feeds, recent articles, category counts and deals, all from the one intel database. */
export async function GET() {
  try {
    const [feeds, dealsResult, articles, categories] = await Promise.all([
      queryFeedSources(),
      // The tracker has no pagination UI, so it must receive every deal.
      queryAllInvestmentDeals(),
      queryRecentIntelArticles(10),
      queryIntelArticleCategoryCounts(),
    ]);

    return NextResponse.json({
      feeds,
      articles,
      deals: dealsResult.deals.map(mapDealForApi),
      dealsTotal: dealsResult.total,
      categories,
    });
  } catch (error) {
    console.error("Dashboard intel error:", error);
    return NextResponse.json({ error: "Dashboard data unavailable" }, { status: 503 });
  }
}
