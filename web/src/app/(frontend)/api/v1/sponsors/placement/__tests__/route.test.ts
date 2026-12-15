import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  queryActiveSponsorshipPlacement: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  queryActiveSponsorshipPlacement: mocks.queryActiveSponsorshipPlacement,
}));

const req = () => new NextRequest("http://localhost/api/v1/sponsors/placement?variant=banner");

describe("GET /api/v1/sponsors/placement", () => {
  beforeEach(() => {
    mocks.queryActiveSponsorshipPlacement.mockReset().mockResolvedValue(null);
  });

  async function get() {
    const { GET } = await import("../route");
    return GET(req());
  }

  it("returns the D1 placement", async () => {
    mocks.queryActiveSponsorshipPlacement.mockResolvedValue({ id: "d1", sponsor_name: "D1", placement_type: "banner" });
    expect((await (await get()).json()).placement.id).toBe("d1");
  });

  it("returns null when there is no active sponsor", async () => {
    expect((await (await get()).json()).placement).toBeNull();
  });
});