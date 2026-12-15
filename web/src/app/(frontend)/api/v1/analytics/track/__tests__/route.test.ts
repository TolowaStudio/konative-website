import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  persistAnalyticsEvent: vi.fn(),
  incrementSponsorshipCounter: vi.fn(),
}));

vi.mock("@/lib/analytics/persistEvent", () => ({
  persistAnalyticsEvent: mocks.persistAnalyticsEvent,
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    incrementSponsorshipCounter: mocks.incrementSponsorshipCounter,
  };
});

const { POST } = await import("../route");

function req(body: unknown) {
  return new NextRequest("https://konative.com/api/v1/analytics/track", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("POST /api/v1/analytics/track", () => {
  beforeEach(() => {
    mocks.persistAnalyticsEvent.mockReset().mockResolvedValue(undefined);
    mocks.incrementSponsorshipCounter.mockReset().mockResolvedValue(true);
  });

  it("returns 400 on missing required fields", async () => {
    const res = await POST(req({ event_type: "sponsor_impression" }));
    expect(res.status).toBe(400);
  });

  it("returns 500 when analytics persist fails, instead of a silent 204", async () => {
    mocks.persistAnalyticsEvent.mockRejectedValue(new Error("persist failed"));
    const res = await POST(
      req({ event_type: "page_view", entity_type: "page", entity_id: "home" }),
    );
    expect(res.status).toBe(500);
  });

  it("increments the sponsorship counter and returns 204 on success", async () => {
    const res = await POST(
      req({ event_type: "sponsor_impression", entity_type: "sponsorship_placement", entity_id: "placement-1" }),
    );
    expect(res.status).toBe(204);
    expect(mocks.incrementSponsorshipCounter).toHaveBeenCalledWith("placement-1", "impressions");
  });

  it("returns 500 when sponsorship increment fails", async () => {
    mocks.incrementSponsorshipCounter.mockResolvedValue(false);
    const res = await POST(
      req({ event_type: "sponsor_click", entity_type: "sponsorship_placement", entity_id: "placement-1" }),
    );
    expect(res.status).toBe(500);
  });

  it("returns 500 when the sponsorship increment throws a database error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.incrementSponsorshipCounter.mockRejectedValue(new Error("db down"));
    const res = await POST(
      req({ event_type: "sponsor_click", entity_type: "sponsorship_placement", entity_id: "placement-1" }),
    );
    expect(res.status).toBe(500);
    errorSpy.mockRestore();
  });
});