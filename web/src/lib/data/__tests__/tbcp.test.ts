import { beforeEach, describe, expect, it, vi } from "vitest";

const queryTbcpAwards = vi.fn();

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  class CloudflareBindingUnavailableError extends Error {}
  return {
    ...actual,
    CloudflareBindingUnavailableError,
    queryTbcpAwards: (...a: unknown[]) => queryTbcpAwards(...a),
  };
});

import { getTbcpSummary } from "../tbcp";

const ROWS = [
  { state: "AK", award_amount_usd: 1_000_000, nofo_round: "Round 1" },
  { state: "AZ", award_amount_usd: 2_000_000, nofo_round: "Round 2" },
];

describe("getTbcpSummary", () => {
  beforeEach(() => {
    queryTbcpAwards.mockReset();
  });

  it("aggregates awards from D1", async () => {
    queryTbcpAwards.mockResolvedValue(ROWS);
    const summary = await getTbcpSummary();
    expect(summary?.totalAwards).toBe(2);
  });

  it("returns null when D1 has no rows", async () => {
    queryTbcpAwards.mockResolvedValue([]);
    expect(await getTbcpSummary()).toBeNull();
  });
});