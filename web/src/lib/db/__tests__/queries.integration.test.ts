/**
 * Seeded integration tests: the real query modules run their real SQL against a
 * real (SQLite) database built from d1/migrations. Nothing here is a mocked row.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyIntelDb, type SqliteTestDb } from "./sqliteD1";

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/client")>()),
  getD1: async () => holder.db,
}));

import {
  countDcFacilities,
  countGenerationPipeline,
  countNetworkFacilities,
  mapDealForApi,
  queryAllInvestmentDeals,
  queryDcFacilitiesByState,
  queryDcFacilityWithScores,
  queryDcProjectsList,
  queryFeedSources,
  queryGenerationPipelineByState,
  queryInvestmentDeals,
  queryIntelArticleCategoryCounts,
  queryNetworkFacilitiesByState,
  queryRecentIntelArticles,
  queryTbcpAwardBySlug,
  queryTbcpAwardsList,
} from "@/lib/db";

let db: SqliteTestDb;

beforeEach(() => {
  db = createEmptyIntelDb();
  holder.db = db;
});
afterEach(() => db.close());

const facility = (id: string, name: string, state: string | null, extra: Record<string, unknown> = {}) => ({
  id, name, state, status: "operational", operator: "Op", city: "City", ...extra,
});

describe("counts", () => {
  it("are 0 on an initialised, empty database", async () => {
    expect(await countDcFacilities()).toBe(0);
    expect(await countNetworkFacilities()).toBe(0);
    expect(await countGenerationPipeline()).toBe(0);
  });

  it("count seeded rows", async () => {
    db.insert("dc_facilities", [facility("a", "A", "VA"), facility("b", "B", "TX")]);
    expect(await countDcFacilities()).toBe(2);
  });

  it("read as numbers when the driver returns COUNT(*) as a string (node-postgres BIGINT)", async () => {
    holder.db = {
      prepare: (sql: string) => {
        const inner = db.prepare(sql);
        return {
          ...inner,
          first: async () => {
            const row = (await inner.first<{ count: number }>())!;
            return { ...row, count: String(row.count) };
          },
        };
      },
    };
    const zero = await countDcFacilities();
    expect(zero).toBe(0);
    expect(typeof zero).toBe("number");
  });
});

describe("dc projects", () => {
  beforeEach(() => {
    db.insert("dc_facilities", [
      facility("scored", "Scored One", "VA", { raw_data: JSON.stringify({ county: "Loudoun", country: "US", sqft: 5000 }) }),
      facility("unscored", "Unscored One", "TX"),
      facility("nullraw", "Null Raw", "OH", { raw_data: "null" }),
    ]);
    db.insert("dc_availability_scores", [
      {
        id: "scored", availability_score: 71, power_score: 30, water_score: 12, fiber_score: 9,
        land_score: 7, permitting_score: 5, momentum_score: 4, lat: 39.04, lng: -77.49,
      },
    ]);
  });

  it("lists only facilities that have a score row, joined to their own scores", async () => {
    const rows = await queryDcProjectsList(10);
    expect(rows).toEqual([
      {
        id: "scored", name: "Scored One", state: "VA", status: "operational",
        availability_score: 71, power_score: 30, water_score: 12, fiber_score: 9,
      },
    ]);
  });

  it("returns the real scores and raw_data fields for a scored facility", async () => {
    const result = await queryDcFacilityWithScores("scored");
    expect(result?.facility).toMatchObject({ name: "Scored One", county: "Loudoun", country: "US", sqft: 5000 });
    expect(result?.scores).toMatchObject({ availability_score: 71, land_score: 7, lat: 39.04, lng: -77.49 });
  });

  it("returns scores: null (never invented numbers or 0,0 coordinates) when unscored", async () => {
    const result = await queryDcFacilityWithScores("unscored");
    expect(result?.facility.name).toBe("Unscored One");
    expect(result?.scores).toBeNull();
  });

  it("does not throw when raw_data is the JSON literal null", async () => {
    const result = await queryDcFacilityWithScores("nullraw");
    expect(result?.facility).toMatchObject({ id: "nullraw", county: null, country: null, sqft: null });
  });

  it("returns null for an unknown facility", async () => {
    expect(await queryDcFacilityWithScores("missing")).toBeNull();
  });
});

describe("by-state market reads match the state exactly", () => {
  beforeEach(() => {
    db.insert("dc_facilities", [
      facility("va1", "Ashburn", "VA"),
      facility("va2", "Reston", "Virginia"),
      facility("va3", "Sterling", " va "),
      facility("nv1", "Reno", "NV"),
      facility("nv2", "Las Vegas", "Nevada"),
      facility("nul", "Nowhere", null),
    ]);
    db.insert("network_facilities", [
      { id: "n1", pdb_id: 1, name: "Eq Ashburn", state: "VA", net_count: 5, ix_count: 2 },
      { id: "n2", pdb_id: 2, name: "Eq Reno", state: "Nevada", net_count: 3, ix_count: 1 },
      { id: "n3", pdb_id: 3, name: "Eq Richmond", state: "Virginia", net_count: 4, ix_count: 1 },
    ]);
  });

  it("dc_facilities: abbreviation + full name match; 'VA' never matches Nevada", async () => {
    const rows = await queryDcFacilitiesByState("VA", 50, "Virginia");
    expect(rows.map((r) => r.id).sort()).toEqual(["va1", "va2", "va3"]);
  });

  it("dc_facilities: abbreviation alone is still an exact match", async () => {
    const rows = await queryDcFacilitiesByState("NV");
    expect(rows.map((r) => r.id)).toEqual(["nv1"]);
  });

  it("network_facilities: Virginia market gets VA and Virginia rows, not Nevada", async () => {
    const rows = await queryNetworkFacilitiesByState("VA", 30, "Virginia");
    expect(rows.map((r) => r.pdb_id).sort()).toEqual([1, 3]);
  });

  it("generation_pipeline: exact abbreviation and year floor", async () => {
    db.insert("generation_pipeline", [
      { id: "g1", plant_id: "p1", plant_name: "Solar", state: "VA", capacity_mw: 100, planned_year: 2030 },
      { id: "g2", plant_id: "p2", plant_name: "Old", state: "VA", capacity_mw: 900, planned_year: 2010 },
      { id: "g3", plant_id: "p3", plant_name: "Other", state: "NV", capacity_mw: 500, planned_year: 2031 },
    ]);
    const rows = await queryGenerationPipelineByState("VA", 2026, 20);
    expect(rows.map((r) => r.plant_id)).toEqual(["p1"]);
  });

  it("generation_pipeline: unknown (NULL) capacity sorts after every sized project, so LIMIT keeps the largest", async () => {
    db.insert("generation_pipeline", [
      { id: "n1", plant_id: "n1", plant_name: "Unknown A", state: "VA", capacity_mw: null, planned_year: 2030 },
      { id: "n2", plant_id: "n2", plant_name: "Unknown B", state: "VA", capacity_mw: null, planned_year: 2030 },
      { id: "s1", plant_id: "s1", plant_name: "Small", state: "VA", capacity_mw: 10, planned_year: 2030 },
      { id: "b1", plant_id: "b1", plant_name: "Big", state: "VA", capacity_mw: 400, planned_year: 2030 },
    ]);
    const top2 = await queryGenerationPipelineByState("VA", 2026, 2);
    expect(top2.map((r) => r.plant_id)).toEqual(["b1", "s1"]);
    const all = await queryGenerationPipelineByState("VA", 2026, 20);
    expect(all.map((r) => r.plant_id)).toEqual(["b1", "s1", "n1", "n2"]);
  });
});

describe("investment deals", () => {
  const deal = (id: string, amount: number | null, raw: string | null, extra: Record<string, unknown> = {}) => ({
    id, title: `Deal ${id}`, slug: `deal-${id}`, status: "active", deal_type: "ma", amount_usd: amount, raw_data: raw, ...extra,
  });

  it("returns every deal, across pages, with no duplicates or gaps (450 > page size, with ties)", async () => {
    const rows = Array.from({ length: 450 }, (_, i) => deal(`d${String(i).padStart(3, "0")}`, i < 50 ? null : 1000 + (i % 40), null));
    db.insert("investment_deals", rows);

    const all = await queryAllInvestmentDeals();
    expect(all.total).toBe(450);
    expect(all.deals).toHaveLength(450);
    expect(new Set(all.deals.map((d) => d.id)).size).toBe(450);
    // Largest value first, NULL amounts last.
    const amounts = all.deals.map((d) => d.amount_usd);
    expect(amounts[0]).toBe(1039);
    expect(amounts.slice(-50).every((a) => a === null)).toBe(true);
  });

  it("a single page is capped at 200 but reports the true total", async () => {
    db.insert("investment_deals", Array.from({ length: 250 }, (_, i) => deal(`d${i}`, i, null)));
    const page = await queryInvestmentDeals({ limit: 999 });
    expect(page.deals).toHaveLength(200);
    expect(page.total).toBe(250);
  });

  it("category filter matches the exact value, whatever the JSON spacing", async () => {
    db.insert("investment_deals", [
      deal("compact", 5, '{"category":"fiber"}'),
      deal("spaced", 4, '{"power_capacity_mw": 10, "category": "fiber"}'),
      deal("prefix", 3, '{"category":"fiber-optic"}'),
      deal("other", 2, '{"category":"power"}'),
      deal("literalnull", 1, "null"),
      deal("broken", 1, "{not json"),
      deal("nulltext", 1, null),
    ]);
    const fiber = await queryInvestmentDeals({ category: "fiber" });
    expect(fiber.deals.map((d) => d.id)).toEqual(["compact", "spaced"]);
    expect(fiber.total).toBe(2);

    const paged = await queryInvestmentDeals({ category: "fiber", limit: 1, offset: 1 });
    expect(paged.deals.map((d) => d.id)).toEqual(["spaced"]);
    expect(paged.total).toBe(2);
  });

  it("mapDealForApi tolerates raw_data that is the JSON literal null / non-object", () => {
    const base = {
      id: "x", title: "X", slug: null, status: null, deal_type: null, amount_usd: null,
      announced_at: null, location_state: null, description: null, source_url: null,
    };
    for (const raw of ["null", "[]", '"str"', "7", "{oops", null]) {
      expect(mapDealForApi({ ...base, raw_data: raw })).toMatchObject({ category: null, power_capacity_mw: null });
    }
  });

  it("status and entity filters apply to the SQL and the total", async () => {
    db.insert("investment_deals", [
      deal("a", 1, null, { status: "active", title: "Acme Fiber" }),
      deal("b", 2, null, { status: "closed", title: "Acme Power" }),
    ]);
    const res = await queryInvestmentDeals({ status: "active", entityName: "Acme" });
    expect(res.deals.map((d) => d.id)).toEqual(["a"]);
    expect(res.total).toBe(1);
  });

  it("entity filter is case-insensitive", async () => {
    db.insert("investment_deals", [
      deal("m", 1, null, { title: "Microsoft Ashburn Campus" }),
      deal("o", 2, null, { title: "Other Campus" }),
    ]);
    for (const q of ["microsoft", "MICROSOFT", "Microsoft"]) {
      const res = await queryInvestmentDeals({ entityName: q });
      expect(res.deals.map((d) => d.id)).toEqual(["m"]);
    }
  });
});

describe("market intel articles and feeds", () => {
  it("returns recent published articles newest-first and counts categories among published only", async () => {
    db.insert("market_intel_articles", [
      { id: "1", title: "Old", source_name: "S", category: "power_grid", published_at: "2026-01-01T00:00:00", url: "https://example.test/1", is_published: 1 },
      { id: "2", title: "New", source_name: "S", category: "power_grid", published_at: "2026-03-01T00:00:00", url: "https://example.test/2", is_published: 1 },
      { id: "3", title: "Draft", source_name: "S", category: "regulatory", published_at: "2026-04-01T00:00:00", url: "https://example.test/3", is_published: 0 },
      { id: "4", title: "Undated", source_name: "S", category: "regulatory", published_at: null, url: null, is_published: 1 },
    ]);
    const recent = await queryRecentIntelArticles(10);
    expect(recent.map((a) => a.id)).toEqual(["2", "1", "4"]);
    expect(await queryRecentIntelArticles(1)).toHaveLength(1);
    expect(await queryIntelArticleCategoryCounts()).toEqual([
      { category: "power_grid", count: 2 },
      { category: "regulatory", count: 1 },
    ]);
  });

  it("is empty (not an error) when the table has no rows", async () => {
    expect(await queryRecentIntelArticles(10)).toEqual([]);
    expect(await queryIntelArticleCategoryCounts()).toEqual([]);
  });

  it("feeds report error_count as unknown (null), never a fabricated 0", async () => {
    db.insert("feed_sources", [
      { id: "f2", name: "Zed", url: "https://example.test/z", lane: "rss", is_active: 0 },
      { id: "f1", name: "Alpha", url: "https://example.test/a", lane: null, is_active: 1 },
    ]);
    expect(await queryFeedSources()).toEqual([
      { id: "f1", name: "Alpha", source_type: "rss", last_fetched_at: null, error_count: null, is_active: true },
      { id: "f2", name: "Zed", source_type: "rss", last_fetched_at: null, error_count: null, is_active: false },
    ]);
  });
});

describe("tribal TBCP reads", () => {
  beforeEach(() => {
    db.insert("tbcp_awards", [
      { id: "a1", slug: "alpha-nation", grantee_name: "Alpha Nation", award_amount_usd: 2_000_000, nofo_round: "1", project_type: "I", state: "WA" },
      { id: "a2", slug: "beta-tribe", grantee_name: "Beta Tribe", award_amount_usd: 5_000_000, nofo_round: "2", project_type: "I", state: "OK" },
    ]);
  });

  it("lists awards largest first", async () => {
    const rows = await queryTbcpAwardsList(10);
    expect(rows?.map((r) => r.slug)).toEqual(["beta-tribe", "alpha-nation"]);
  });

  it("finds one award by slug and null for an unknown slug", async () => {
    expect((await queryTbcpAwardBySlug("alpha-nation"))?.grantee_name).toBe("Alpha Nation");
    expect(await queryTbcpAwardBySlug("nope")).toBeNull();
  });

  it("surfaces a database failure instead of returning an empty list", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.raw.exec("DROP TABLE tbcp_awards");
    await expect(queryTbcpAwardsList(10)).rejects.toThrow(/tbcp_awards/);
    await expect(queryTbcpAwardBySlug("alpha-nation")).rejects.toThrow(/tbcp_awards/);
    errorSpy.mockRestore();
  });
});
