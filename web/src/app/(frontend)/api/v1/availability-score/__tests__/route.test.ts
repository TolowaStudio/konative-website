import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  queryInterconnectionQueueRadius: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  queryInterconnectionQueueRadius: mocks.queryInterconnectionQueueRadius,
}));

const d1Row = { id: "q1", capacity_mw: 100, poi_lat: 51, poi_lng: -114, distance_km: 10 };
const req = () => new NextRequest("http://localhost/api/v1/availability-score?lat=51&lng=-114");

describe("GET /api/v1/availability-score queue source", () => {
  beforeEach(() => {
    mocks.queryInterconnectionQueueRadius.mockReset().mockResolvedValue([d1Row]);
  });

  async function get() {
    const { GET } = await import("../route");
    return GET(req());
  }

  it("reads the queue from D1", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(mocks.queryInterconnectionQueueRadius).toHaveBeenCalledWith(51, -114, 50);
  });

  it("returns a score when the D1 queue is empty", async () => {
    mocks.queryInterconnectionQueueRadius.mockResolvedValue([]);
    const res = await get();
    expect(res.status).toBe(200);
  });
});