import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  queryInterconnectionQueueRadius: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  queryInterconnectionQueueRadius: mocks.queryInterconnectionQueueRadius,
}));

const row = {
  id: "q1", authority: "AESO", project_name: "P", capacity_mw: 100, resource_type: "solar",
  study_phase: "s", queue_date: "2026-01-01", expected_cod: null, poi_name: null,
  poi_lat: 51, poi_lng: -114, source_url: "u", last_updated: "2026-01-01", distance_km: 3,
};

const req = () => new NextRequest("http://localhost/api/v1/queue?lat=51&lng=-114&radius_km=50");

describe("GET /api/v1/queue", () => {
  beforeEach(() => {
    mocks.queryInterconnectionQueueRadius.mockReset().mockResolvedValue([row]);
  });

  it("returns rows from D1", async () => {
    const { GET } = await import("../route");
    const res = await GET(req());
    expect((await res.json()).rows).toHaveLength(1);
  });

  it("returns empty rows when D1 queue is empty", async () => {
    mocks.queryInterconnectionQueueRadius.mockResolvedValue([]);
    const { GET } = await import("../route");
    const res = await GET(req());
    expect((await res.json()).rows).toEqual([]);
  });
});