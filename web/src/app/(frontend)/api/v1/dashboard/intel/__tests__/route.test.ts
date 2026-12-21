import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyIntelDb, type SqliteTestDb } from "@/lib/db/__tests__/sqliteD1";

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/client")>()),
  getD1: async () => holder.db,
}));

import { GET } from "../route";

/**
 * Rows exactly as the retired REST queries returned them (before KON-6):
 *   feed_sources     ?order=name
 *   market_intel_articles ?is_published=eq.true&order=published_at.desc&limit=10 (+ category counts over all published)
 *   investment_deals ?order=deal_value_usd.desc.nullslast   (no row limit)
 * They are loaded into the single database through the same column mapping the
 * data copy uses, then the migrated endpoint must reproduce the legacy results.
 */
const legacyFeeds = [
  { id: "fs1", name: "Alpha Wire", source_type: "rss", last_fetched_at: "2026-03-01T10:00:00", is_active: true },
  { id: "fs2", name: "Zeta Feed", source_type: "api", last_fetched_at: null, is_active: false },
];

const legacyArticles = Array.from({ length: 14 }, (_, i) => ({
  id: `art${i}`,
  title: `Article ${i}`,
  source_name: i % 2 ? "Wire A" : "Wire B",
  category: ["power_grid", "investment_ma", "regulatory"][i % 3],
  // art13 is newest.
  published_at: `2026-02-${String(i + 1).padStart(2, "0")}T00:00:00`,
  url: `https://example.test/a/${i}`,
  is_published: true,
}));
const legacyDraft = {
  id: "draft", title: "Unpublished", source_name: "Wire A", category: "regulatory",
  published_at: "2026-04-01T00:00:00", url: "https://example.test/draft", is_published: false,
};

const legacyDeals = Array.from({ length: 150 }, (_, i) => ({
  id: `deal${String(i).padStart(3, "0")}`,
  entity_name: `Entity ${i}`,
  deal_type: i % 2 ? "ma" : "capex",
  deal_value_usd: i < 20 ? null : 1_000_000 * (200 - i),
  status: "active",
  power_capacity_mw: i % 3 === 0 ? 50 + i : null,
}));

let db: SqliteTestDb;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  db = createEmptyIntelDb();
  holder.db = db;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  db.close();
  errorSpy.mockRestore();
});

function loadLegacyFixtures(dealRows = legacyDeals) {
  db.insert(
    "feed_sources",
    legacyFeeds.map((f) => ({
      id: f.id, name: f.name, url: `https://example.test/${f.id}`, lane: f.source_type,
      is_active: f.is_active ? 1 : 0, last_fetched_at: f.last_fetched_at,
    })),
  );
  db.insert(
    "market_intel_articles",
    [...legacyArticles, legacyDraft].map((a) => ({ ...a, is_published: a.is_published ? 1 : 0 })),
  );
  db.insert(
    "investment_deals",
    dealRows.map((d) => ({
      id: d.id, title: d.entity_name, deal_type: d.deal_type, amount_usd: d.deal_value_usd, status: d.status,
      raw_data: JSON.stringify(d.power_capacity_mw == null ? {} : { power_capacity_mw: d.power_capacity_mw }),
    })),
  );
}

/** Legacy ordering: deal_value_usd desc, NULLs last. */
function legacyDealOrder(rows: typeof legacyDeals) {
  return [...rows].sort((a, b) => {
    if (a.deal_value_usd == null && b.deal_value_usd == null) return a.id.localeCompare(b.id);
    if (a.deal_value_usd == null) return 1;
    if (b.deal_value_usd == null) return -1;
    return b.deal_value_usd - a.deal_value_usd || a.id.localeCompare(b.id);
  });
}

describe("GET /api/v1/dashboard/intel — equivalence with the legacy reads", () => {
  it("reproduces the legacy articles, category counts, feeds and deals from the single database", async () => {
    loadLegacyFixtures();
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    // Articles: 10 newest published, draft excluded, legacy field set.
    const expectedArticles = [...legacyArticles]
      .sort((a, b) => b.published_at.localeCompare(a.published_at))
      .slice(0, 10)
      .map(({ id, title, source_name, category, published_at, url }) => ({ id, title, source_name, category, published_at, url }));
    expect(body.articles).toEqual(expectedArticles);
    expect(body.articles.map((a: { id: string }) => a.id)).not.toContain("draft");

    // Categories: counted over ALL published articles (not just the 10 shown), largest first.
    const legacyCounts: Record<string, number> = {};
    for (const a of legacyArticles) legacyCounts[a.category] = (legacyCounts[a.category] ?? 0) + 1;
    expect(body.categories).toEqual(
      Object.entries(legacyCounts)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)),
    );
    expect(body.categories.reduce((s: number, c: { count: number }) => s + c.count, 0)).toBe(14);

    // Feeds: legacy columns, ordered by name. error_count is unknown now, not 0.
    expect(body.feeds).toEqual(
      legacyFeeds.map((f) => ({ ...f, error_count: null })),
    );

    // Deals: all 150 (the legacy request had no limit), same order and fields.
    expect(body.dealsTotal).toBe(150);
    expect(body.deals).toHaveLength(150);
    expect(
      body.deals.map((d: Record<string, unknown>) => ({
        id: d.id, entity_name: d.entity_name, deal_type: d.deal_type, deal_value_usd: d.deal_value_usd,
        status: d.status, power_capacity_mw: d.power_capacity_mw,
      })),
    ).toEqual(
      legacyDealOrder(legacyDeals).map(({ id, entity_name, deal_type, deal_value_usd, status, power_capacity_mw }) => ({
        id, entity_name, deal_type, deal_value_usd, status, power_capacity_mw,
      })),
    );
  });

  it("does not truncate the tracker: 101 deals, and well past one internal page (450), all come back", async () => {
    for (const n of [101, 450]) {
      db.close();
      db = createEmptyIntelDb();
      holder.db = db;
      const rows = Array.from({ length: n }, (_, i) => ({
        id: `d${String(i).padStart(4, "0")}`, entity_name: `E${i}`, deal_type: "ma",
        deal_value_usd: 1000 + i, status: "active", power_capacity_mw: null,
      }));
      db.insert(
        "investment_deals",
        rows.map((d) => ({ id: d.id, title: d.entity_name, amount_usd: d.deal_value_usd, status: d.status })),
      );
      const body = await (await GET()).json();
      expect(body.dealsTotal).toBe(n);
      expect(body.deals).toHaveLength(n);
      expect(new Set(body.deals.map((d: { id: string }) => d.id)).size).toBe(n);
    }
  });

  it("serves articles that exist only in the database (no editorial-CMS dependency)", async () => {
    db.insert("market_intel_articles", [
      { id: "only-db", title: "Only in DB", source_name: "S", category: "tribal_indigenous", published_at: "2026-05-01T00:00:00", url: "https://example.test/x", is_published: 1 },
    ]);
    const body = await (await GET()).json();
    expect(body.articles.map((a: { id: string }) => a.id)).toEqual(["only-db"]);
    expect(body.categories).toEqual([{ category: "tribal_indigenous", count: 1 }]);
  });

  it("returns empty collections (200) for an empty but initialised database", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ feeds: [], articles: [], deals: [], dealsTotal: 0, categories: [] });
  });

  it("returns 503 when the database fails — it does not look like an empty dashboard", async () => {
    db.raw.exec("DROP TABLE market_intel_articles");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Dashboard data unavailable" });
  });
});
