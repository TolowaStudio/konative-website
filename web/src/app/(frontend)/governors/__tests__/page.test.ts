import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectText } from "@/lib/db/__tests__/collectText";

const mocks = vi.hoisted(() => ({
  fetchGovernorDeskStats: vi.fn(),
}));

vi.mock("@/lib/governorDeskStats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/governorDeskStats")>();
  return {
    ...actual,
    fetchGovernorDeskStats: mocks.fetchGovernorDeskStats,
  };
});

vi.mock("../GovernorMapClient", () => ({
  default: "governor-map-client",
}));

describe("/governors page", () => {
  beforeEach(() => {
    mocks.fetchGovernorDeskStats.mockReset();
  });

  it("renders stalledCount and governorFocusCount when stats are returned without stalledAt", async () => {
    mocks.fetchGovernorDeskStats.mockResolvedValue({
      stalledCount: 14,
      governorFocusCount: 8,
      newestStalledAt: undefined,
      asOfLabel: null,
      hideStalledStat: false,
    });

    const { default: GovernorsPage } = await import("../page");
    const text = collectText(await GovernorsPage(), [], { renderComponents: true }).join(" ");

    expect(text).toMatch(/14\s+stalled project records/);
    expect(text).toMatch(/8\s+governor focus states/);
    expect(text).not.toContain("snapshot refreshing");
  });

  it("still renders stalledCount alongside asOfLabel when hideStalledStat is true", async () => {
    mocks.fetchGovernorDeskStats.mockResolvedValue({
      stalledCount: 14,
      governorFocusCount: 8,
      newestStalledAt: "2026-01-01T00:00:00.000Z",
      asOfLabel: "Data as of Jan 1, 2026 (UTC)",
      hideStalledStat: true,
    });

    const { default: GovernorsPage } = await import("../page");
    const text = collectText(await GovernorsPage(), [], { renderComponents: true }).join(" ");

    expect(text).toMatch(/14\s+stalled project records/);
    expect(text).toContain("Data as of Jan 1, 2026 (UTC)");
    expect(text).not.toContain("snapshot refreshing");
  });

  it("renders dash fallbacks without internal refresh copy when stats fetch fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.fetchGovernorDeskStats.mockRejectedValue(new Error("sanity down"));

    const { default: GovernorsPage } = await import("../page");
    const text = collectText(await GovernorsPage(), [], { renderComponents: true }).join(" ");

    expect(text).toMatch(/—\s+stalled project records/);
    expect(text).toMatch(/—\s+governor focus states/);
    expect(text).not.toContain("snapshot refreshing");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
