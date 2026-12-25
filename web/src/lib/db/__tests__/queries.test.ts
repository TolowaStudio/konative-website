import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getD1: vi.fn() }));

vi.mock("@/lib/db/client", () => ({
  getD1: mocks.getD1,
  rethrowD1OperationFailure: (_op: string, error: unknown) => {
    throw error;
  },
}));

import { incrementSponsorshipCounter } from "../queries/sponsorship";
import { mapDealForApi, queryInvestmentDeals } from "../queries/investment-deals";
import {
  queryGenerationPipelineByState,
  queryNetworkFacilitiesByState,
} from "../queries/market-intel";

interface Call {
  sql: string;
  binds: unknown[];
}

function fakeDb(opts: {
  first?: unknown;
  all?: unknown[];
  changes?: number;
  fail?: Error;
}) {
  const calls: Call[] = [];
  const db = {
    prepare(sql: string) {
      const call: Call = { sql, binds: [] };
      calls.push(call);
      const stmt = {
        bind(...binds: unknown[]) {
          call.binds = binds;
          return stmt;
        },
        async first() {
          if (opts.fail) throw opts.fail;
          return opts.first ?? null;
        },
        async all() {
          if (opts.fail) throw opts.fail;
          return { results: opts.all ?? [] };
        },
        async run() {
          if (opts.fail) throw opts.fail;
          return { meta: { changes: opts.changes ?? 0 } };
        },
      };
      return stmt;
    },
  };
  return { db, calls };
}

describe("incrementSponsorshipCounter", () => {
  beforeEach(() => mocks.getD1.mockReset());

  it("bumps the counter atomically and tolerates NULL counters via COALESCE", async () => {
    const { db, calls } = fakeDb({ changes: 1 });
    mocks.getD1.mockResolvedValue(db);

    await expect(incrementSponsorshipCounter("p1", "impressions")).resolves.toBe(true);

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("SET impressions = COALESCE(impressions, 0) + 1");
    expect(calls[0].binds).toEqual(["p1"]);
  });

  it("returns false when the placement does not exist", async () => {
    mocks.getD1.mockResolvedValue(fakeDb({ changes: 0 }).db);
    await expect(incrementSponsorshipCounter("missing", "clicks")).resolves.toBe(false);
  });

  it("rethrows database errors instead of reporting them as an unknown placement", async () => {
    mocks.getD1.mockResolvedValue(fakeDb({ fail: new Error("connection reset") }).db);
    await expect(incrementSponsorshipCounter("p1", "clicks")).rejects.toThrow("connection reset");
  });
});

describe("queryInvestmentDeals / mapDealForApi", () => {
  beforeEach(() => mocks.getD1.mockReset());

  const row = {
    id: "d1", title: "Acme Fiber", slug: "acme", status: "active", deal_type: "ma",
    amount_usd: 1000, announced_at: "2026-01-01", location_state: "WA", description: "d",
    source_url: "https://x", raw_data: JSON.stringify({ category: "fiber", power_capacity_mw: 12 }),
  };

  it("filters, caps the limit at 200 and returns rows with the total count", async () => {
    const { db, calls } = fakeDb({ first: { count: 7 }, all: [row] });
    mocks.getD1.mockResolvedValue(db);

    const out = await queryInvestmentDeals({ status: "active", entityName: "Acme", limit: 9999, offset: 3 });

    expect(out).toEqual({ deals: [row], total: 7 });
    // Postgres LIKE is case-sensitive: the portable form lowers both the column and the pattern.
    expect(calls[0].sql).toContain("WHERE status = ? AND LOWER(title) LIKE ?");
    expect(calls[0].binds).toEqual(["active", "%acme%"]);
    expect(calls[1].binds).toEqual(["active", "%acme%", 200, 3]);
  });

  it("propagates database failures", async () => {
    mocks.getD1.mockResolvedValue(fakeDb({ fail: new Error("db down") }).db);
    await expect(queryInvestmentDeals()).rejects.toThrow("db down");
  });

  it("maps rows to the legacy API shape and survives malformed raw_data", () => {
    expect(mapDealForApi(row)).toMatchObject({
      entity_name: "Acme Fiber", deal_value_usd: 1000, category: "fiber", power_capacity_mw: 12,
    });
    expect(mapDealForApi({ ...row, raw_data: "{not json" })).toMatchObject({
      category: null, power_capacity_mw: null,
    });
  });
});

describe("market-intel by-state queries", () => {
  beforeEach(() => mocks.getD1.mockReset());

  it("queryNetworkFacilitiesByState binds the normalised exact state values and limit (no LIKE pattern)", async () => {
    const { db, calls } = fakeDb({ all: [{ pdb_id: 1, name: "n" }] });
    mocks.getD1.mockResolvedValue(db);
    const rows = await queryNetworkFacilitiesByState("va", 5, "Virginia");
    expect(rows).toHaveLength(1);
    expect(calls[0].binds).toEqual(["VA", "VIRGINIA", 5]);
    expect(calls[0].sql).not.toMatch(/LIKE/i);
  });

  it("queryGenerationPipelineByState binds state, min year and limit", async () => {
    const { db, calls } = fakeDb({ all: [{ plant_id: "p" }] });
    mocks.getD1.mockResolvedValue(db);
    const rows = await queryGenerationPipelineByState("TX", 2026, 20);
    expect(rows).toHaveLength(1);
    expect(calls[0].binds).toEqual(["TX", 2026, 20]);
    // Postgres puts NULLs first under DESC; the portable form orders NULL capacity last explicitly.
    expect(calls[0].sql).toMatch(/ORDER BY capacity_mw IS NULL, capacity_mw DESC, plant_id/);
  });

  it("both propagate database failures", async () => {
    mocks.getD1.mockResolvedValue(fakeDb({ fail: new Error("db down") }).db);
    await expect(queryNetworkFacilitiesByState("VA")).rejects.toThrow("db down");
    await expect(queryGenerationPipelineByState("VA", 2026)).rejects.toThrow("db down");
  });
});
