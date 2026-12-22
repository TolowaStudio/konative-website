import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchGovernorDeskStats: vi.fn(),
  fetchMarketSlugsWithIndexedProjects: vi.fn(),
}));

vi.mock("../../lib/governorDeskStats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/governorDeskStats")>();
  return {
    ...actual,
    fetchGovernorDeskStats: mocks.fetchGovernorDeskStats,
  };
});

vi.mock("../../lib/marketPageIndex", () => ({
  fetchMarketSlugsWithIndexedProjects: mocks.fetchMarketSlugsWithIndexedProjects,
}));

describe("sitemap.ts (KON-59 visibility gates)", () => {
  beforeEach(() => {
    mocks.fetchGovernorDeskStats.mockReset();
    mocks.fetchMarketSlugsWithIndexedProjects.mockReset();
  });

  it("excludes /governors when fetchGovernorDeskStats rejects and logs the failure", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.fetchGovernorDeskStats.mockRejectedValue(new Error("sanity unreachable"));
    mocks.fetchMarketSlugsWithIndexedProjects.mockResolvedValue(new Set(["virginia"]));

    const { default: sitemap } = await import("../sitemap");
    const entries = await sitemap();

    expect(entries.some((e) => e.url === "https://konative.com/governors")).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(
      "[sitemap] fetchGovernorDeskStats failed:",
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it("excludes /governors when governorFocusCount is 0", async () => {
    mocks.fetchGovernorDeskStats.mockResolvedValue({
      stalledCount: 10,
      governorFocusCount: 0,
      asOfLabel: null,
      hideStalledStat: false,
    });
    mocks.fetchMarketSlugsWithIndexedProjects.mockResolvedValue(new Set(["virginia"]));

    const { default: sitemap } = await import("../sitemap");
    const entries = await sitemap();

    expect(entries.some((e) => e.url === "https://konative.com/governors")).toBe(false);
  });

  it("includes /governors when governorFocusCount > 0", async () => {
    mocks.fetchGovernorDeskStats.mockResolvedValue({
      stalledCount: 10,
      governorFocusCount: 8,
      asOfLabel: null,
      hideStalledStat: false,
    });
    mocks.fetchMarketSlugsWithIndexedProjects.mockResolvedValue(new Set(["virginia"]));

    const { default: sitemap } = await import("../sitemap");
    const entries = await sitemap();

    expect(entries.some((e) => e.url === "https://konative.com/governors")).toBe(true);
  });

  it("includes only market slugs returned by fetchMarketSlugsWithIndexedProjects", async () => {
    mocks.fetchGovernorDeskStats.mockResolvedValue({
      stalledCount: 10,
      governorFocusCount: 8,
      asOfLabel: null,
      hideStalledStat: false,
    });
    mocks.fetchMarketSlugsWithIndexedProjects.mockResolvedValue(new Set(["virginia", "texas"]));

    const { default: sitemap } = await import("../sitemap");
    const entries = await sitemap();
    const marketUrls = entries
      .filter((e) => e.url.startsWith("https://konative.com/markets/"))
      .map((e) => e.url);

    expect(marketUrls).toEqual([
      "https://konative.com/markets/virginia",
      "https://konative.com/markets/texas",
    ]);
    expect(marketUrls).not.toContain("https://konative.com/markets/nunavut");
    expect(marketUrls).not.toContain("https://konative.com/markets/michigan");
  });

  it("excludes all market pages and logs when fetchMarketSlugsWithIndexedProjects rejects", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.fetchGovernorDeskStats.mockResolvedValue({
      stalledCount: 10,
      governorFocusCount: 8,
      asOfLabel: null,
      hideStalledStat: false,
    });
    mocks.fetchMarketSlugsWithIndexedProjects.mockRejectedValue(new Error("sanity down"));

    const { default: sitemap } = await import("../sitemap");
    const entries = await sitemap();
    const marketUrls = entries.filter((e) => e.url.startsWith("https://konative.com/markets/"));

    expect(marketUrls).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(
      "[sitemap] fetchMarketSlugsWithIndexedProjects failed:",
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });
});
