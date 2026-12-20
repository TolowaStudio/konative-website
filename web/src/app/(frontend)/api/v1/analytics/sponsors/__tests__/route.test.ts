import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  querySponsorshipPlacements: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  querySponsorshipPlacements: mocks.querySponsorshipPlacements,
}));

const req = () => new NextRequest("http://localhost/api/v1/analytics/sponsors?sponsor_name=zzz");

describe("GET /api/v1/analytics/sponsors", () => {
  beforeEach(() => {
    mocks.querySponsorshipPlacements.mockReset().mockResolvedValue([]);
  });

  async function get() {
    const { GET } = await import("../route");
    return GET(req());
  }

  it("returns placements from D1 only", async () => {
    mocks.querySponsorshipPlacements.mockResolvedValue([
      { id: "d1", sponsor_name: "Acme", impressions: 10, clicks: 1, is_active: 1 },
    ]);
    const body = await (await get()).json();
    expect(body.placements).toHaveLength(1);
    expect(body.placements[0].ctr).toBe("10.00%");
  });

  it("returns an empty list when D1 has no matches", async () => {
    expect((await (await get()).json()).placements).toEqual([]);
  });
});