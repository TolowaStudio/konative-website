import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryFeedSources: vi.fn(),
  queryInvestmentDeals: vi.fn(),
  sanityFetch: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  queryFeedSources: mocks.queryFeedSources,
  queryInvestmentDeals: mocks.queryInvestmentDeals,
}));
vi.mock("@sanity/client", () => ({ createClient: () => ({ fetch: mocks.sanityFetch }) }));

describe("GET /api/v1/dashboard/intel", () => {
  beforeEach(() => {
    mocks.queryFeedSources.mockReset().mockResolvedValue([
      { id: "s1", name: "Feed", source_type: "rss", last_fetched_at: null, error_count: 0, is_active: true },
    ]);
    mocks.queryInvestmentDeals.mockReset().mockResolvedValue({
      deals: [
        {
          id: "d1", title: "Acme Fiber", slug: null, status: "active", deal_type: "ma", amount_usd: 5,
          announced_at: null, location_state: null, description: null, source_url: null, raw_data: null,
        },
      ],
      total: 1,
    });
    mocks.sanityFetch.mockReset().mockResolvedValue([{ category: "power_grid" }]);
  });

  it("serves feeds and deals from @/lib/db and articles from Sanity", async () => {
    const { GET } = await import("../route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(mocks.queryFeedSources).toHaveBeenCalled();
    expect(mocks.queryInvestmentDeals).toHaveBeenCalledWith({ limit: 100 });
    const body = await res.json();
    expect(body.feeds).toHaveLength(1);
    expect(body.deals[0].entity_name).toBe("Acme Fiber");
    expect(body.categories).toEqual([{ category: "power_grid", count: 1 }]);
  });

  it("returns 503 when the database fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.queryFeedSources.mockRejectedValue(new Error("db down"));
    const { GET } = await import("../route");
    expect((await GET()).status).toBe(503);
    errorSpy.mockRestore();
  });
});
