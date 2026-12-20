import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectText } from "@/lib/db/__tests__/collectText";

const mocks = vi.hoisted(() => ({
  queryDcFacilitiesByState: vi.fn(),
  queryNetworkFacilitiesByState: vi.fn(),
  queryGenerationPipelineByState: vi.fn(),
  sanityFetch: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  queryDcFacilitiesByState: mocks.queryDcFacilitiesByState,
  queryNetworkFacilitiesByState: mocks.queryNetworkFacilitiesByState,
  queryGenerationPipelineByState: mocks.queryGenerationPipelineByState,
}));
vi.mock("@sanity/client", () => ({ createClient: () => ({ fetch: mocks.sanityFetch }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/link", () => ({ default: "a" }));

const params = (state: string) => ({ params: Promise.resolve({ state }) });

describe("/markets/[state] page", () => {
  beforeEach(() => {
    mocks.queryDcFacilitiesByState.mockReset().mockResolvedValue([
      { id: "f1", name: "Loudoun Campus", operator: "Op", city: "Ashburn", state: "VA", status: "operational", capacity_mw: 100, facility_type: "colo" },
    ]);
    mocks.queryNetworkFacilitiesByState.mockReset().mockResolvedValue([]);
    mocks.queryGenerationPipelineByState.mockReset().mockResolvedValue([]);
    mocks.sanityFetch.mockReset().mockResolvedValue([]);
  });

  it("serves facilities, network and power from the @/lib/db query helpers", async () => {
    const { default: MarketPage } = await import("../[state]/page");
    const text = collectText(await MarketPage(params("virginia"))).join(" ");
    expect(mocks.queryDcFacilitiesByState).toHaveBeenCalledWith("VA", 50, "Virginia");
    expect(mocks.queryNetworkFacilitiesByState).toHaveBeenCalledWith("VA", 30, "Virginia");
    expect(mocks.queryGenerationPipelineByState).toHaveBeenCalledWith("VA", new Date().getFullYear(), 20);
    expect(text).toContain("Loudoun Campus");
  });

  it("fails loudly when the database is down instead of rendering an empty market", async () => {
    mocks.queryDcFacilitiesByState.mockRejectedValue(new Error("db down"));
    const { default: MarketPage } = await import("../[state]/page");
    await expect(MarketPage(params("virginia"))).rejects.toThrow("db down");
  });

  it("still renders when only the Sanity editorial fetch fails", async () => {
    mocks.sanityFetch.mockRejectedValue(new Error("sanity down"));
    const { default: MarketPage } = await import("../[state]/page");
    const text = collectText(await MarketPage(params("virginia"))).join(" ");
    expect(text).toContain("Loudoun Campus");
  });

  it("404s for an unknown market without touching the database", async () => {
    const { default: MarketPage } = await import("../[state]/page");
    await expect(MarketPage(params("atlantis"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.queryDcFacilitiesByState).not.toHaveBeenCalled();
  });
});
