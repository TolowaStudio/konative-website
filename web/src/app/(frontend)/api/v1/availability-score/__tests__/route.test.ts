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

  it("reads the queue from D1 and scores from the returned rows", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(mocks.queryInterconnectionQueueRadius).toHaveBeenCalledWith(51, -114, 50);
    const body = await res.json();
    // 100 MW within 50 km -> "limited" (5); nearest POI 10 km -> distance score 25.
    expect(body.dimensions.queue.score).toBe(5);
    expect(body.dimensions.queue.detail).toContain("100 MW in queue within 50 km");
    expect(body.dimensions.power.detail).toContain("10.0 km to nearest queue POI");
  });

  it("scores the queue dimensions as empty when the D1 queue has no rows", async () => {
    mocks.queryInterconnectionQueueRadius.mockResolvedValue([]);
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dimensions.queue.score).toBe(0);
    expect(body.dimensions.queue.detail).toContain("0 MW in queue within 50 km");
    expect(body.dimensions.power.detail).toContain("No queue POIs found nearby");
  });

  it("the populated and empty queues produce different overall scores (queue result is not discarded)", async () => {
    const populated = await (await get()).json();
    mocks.queryInterconnectionQueueRadius.mockResolvedValue([]);
    const empty = await (await get()).json();
    expect(populated.score).toBeGreaterThan(empty.score);
  });
});