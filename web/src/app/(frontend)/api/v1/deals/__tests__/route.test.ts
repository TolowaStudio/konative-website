import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryInvestmentDeals: vi.fn() }));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  queryInvestmentDeals: mocks.queryInvestmentDeals,
}));

const row = {
  id: "d1", title: "Acme Fiber", slug: "acme", status: "active", deal_type: "ma",
  amount_usd: 1000, announced_at: "2026-01-01", location_state: "WA", description: null,
  source_url: null, raw_data: JSON.stringify({ category: "fiber", power_capacity_mw: 12 }),
};

function req(qs = "") {
  return new NextRequest(`http://localhost/api/v1/deals${qs}`);
}

describe("GET /api/v1/deals", () => {
  beforeEach(() => {
    mocks.queryInvestmentDeals.mockReset().mockResolvedValue({ deals: [row], total: 1 });
  });

  it("serves deals from queryInvestmentDeals with legacy field names", async () => {
    const { GET } = await import("../route");
    const res = await GET(req("?status=active&limit=500&offset=5&entity_name=Acme"));
    expect(res.status).toBe(200);
    expect(mocks.queryInvestmentDeals).toHaveBeenCalledWith({
      category: undefined, entityName: "Acme", status: "active", limit: 200, offset: 5,
    });
    const body = await res.json();
    expect(body.total).toBe(1);
    expect(body.deals[0]).toMatchObject({ entity_name: "Acme Fiber", category: "fiber", power_capacity_mw: 12 });
  });

  it("returns 503, not an empty 200, when the database fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.queryInvestmentDeals.mockRejectedValue(new Error("db down"));
    const { GET } = await import("../route");
    const res = await GET(req());
    expect(res.status).toBe(503);
    errorSpy.mockRestore();
  });
});
