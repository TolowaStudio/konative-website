import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectText } from "@/lib/db/__tests__/collectText";

const mocks = vi.hoisted(() => ({
  queryDcProjectsList: vi.fn(),
  queryDcFacilityWithScores: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("@/lib/db", () => ({
  queryDcProjectsList: mocks.queryDcProjectsList,
  queryDcFacilityWithScores: mocks.queryDcFacilityWithScores,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("next/link", () => ({ default: "a" }));

describe("/projects page", () => {
  beforeEach(() => {
    mocks.queryDcProjectsList.mockReset();
    mocks.queryDcFacilityWithScores.mockReset();
    mocks.notFound.mockClear();
  });

  it("renders facilities returned by the @/lib/db query helper", async () => {
    mocks.queryDcProjectsList.mockResolvedValue([
      {
        id: "f1", name: "Ashburn One", state: "VA", status: "operational",
        availability_score: 80, power_score: 20, water_score: 10, fiber_score: 15,
      },
    ]);
    const { default: ProjectsPage } = await import("../page");
    const text = collectText(await ProjectsPage()).join(" ");
    expect(mocks.queryDcProjectsList).toHaveBeenCalledWith(500);
    expect(text).toContain("Ashburn One");
    expect(text).toContain("VA");
  });

  it("propagates a database failure instead of rendering an empty list", async () => {
    mocks.queryDcProjectsList.mockRejectedValue(new Error("db down"));
    const { default: ProjectsPage } = await import("../page");
    await expect(ProjectsPage()).rejects.toThrow("db down");
  });

  it("detail page renders a facility from queryDcFacilityWithScores", async () => {
    mocks.queryDcFacilityWithScores.mockResolvedValue({
      facility: {
        id: "f1", name: "Ashburn One", operator: "Op", city: "Ashburn", state: "VA",
        county: null, country: "US", sqft: null, capacity_mw: 50, status: "operational",
        facility_type: "colo", source_url: null, source: "im3", ingested_at: null,
      },
      scores: {
        availability_score: 80, power_score: 20, water_score: 10, fiber_score: 15,
        land_score: 5, permitting_score: 5, momentum_score: 5, lat: 39, lng: -77,
      },
    });
    const { default: DetailPage } = await import("../[id]/page");
    const text = collectText(await DetailPage({ params: Promise.resolve({ id: "f1" }) }), [], {
      renderComponents: true,
    }).join(" ");
    expect(mocks.queryDcFacilityWithScores).toHaveBeenCalledWith("f1");
    expect(text).toContain("Ashburn One");
    expect(text).toContain("Availability Score");
    // The score bars render their labels; proves the unscored test's absence checks can fail.
    expect(text).toContain("Permitting");
    expect(text).toContain("Momentum");
    expect(text).not.toContain("Not yet scored");
  });

  it("detail page says a facility is not yet scored instead of showing invented scores", async () => {
    mocks.queryDcFacilityWithScores.mockResolvedValue({
      facility: {
        id: "f2", name: "Unscored Site", operator: null, city: null, state: "TX",
        county: null, country: "US", sqft: null, capacity_mw: null, status: "planned",
        facility_type: null, source_url: null, source: null, ingested_at: null,
      },
      scores: null,
    });
    const { default: DetailPage } = await import("../[id]/page");
    const text = collectText(await DetailPage({ params: Promise.resolve({ id: "f2" }) }), [], {
      renderComponents: true,
    }).join(" ");
    expect(text).toContain("Unscored Site");
    expect(text).toContain("Not yet scored");
    expect(text).not.toContain("Availability Score");
    expect(text).not.toContain("Permitting");
    expect(text).not.toContain("Momentum");
  });

  it("detail page 404s when the facility is absent and propagates database failures", async () => {
    mocks.queryDcFacilityWithScores.mockResolvedValue(null);
    const { default: DetailPage } = await import("../[id]/page");
    await expect(DetailPage({ params: Promise.resolve({ id: "missing" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    mocks.queryDcFacilityWithScores.mockRejectedValue(new Error("db down"));
    await expect(DetailPage({ params: Promise.resolve({ id: "f1" }) })).rejects.toThrow("db down");
  });
});
