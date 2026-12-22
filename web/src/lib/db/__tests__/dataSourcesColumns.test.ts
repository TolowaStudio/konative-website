import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * KON-58: live health returned 503 with `column "row_count" does not exist`. The live Postgres registry still has
 * the original key / record_count / last_ingested_at columns. countIndexedWaterSites must work on both naming
 * schemes, and still fail closed when the table matches neither.
 */
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db/client", () => ({
  getD1: async () => state.db,
  rethrowD1OperationFailure: (_op: string, error: unknown) => {
    throw error;
  },
}));

import { countIndexedWaterSites } from "../queries/data-sources";

type Stmt = { first: () => Promise<unknown>; all: () => Promise<{ results: unknown[] }> };

/** Fake Postgres: `columns` is what information_schema reports; any query naming a column not in it fails like Postgres. */
function fakeDb(columns: string[], countRow: { count: number | string } | null) {
  const sqls: string[] = [];
  const db = {
    prepare(sql: string): Stmt {
      sqls.push(sql);
      const missing = ["row_count", "source_key", "updated_at", "record_count", "key", "last_ingested_at"].find(
        (c) => !sql.includes("information_schema") && new RegExp(`\\b${c}\\b`).test(sql) && !columns.includes(c),
      );
      const fail = () => {
        if (missing) throw Object.assign(new Error(`column "${missing}" does not exist`), { code: "42703" });
      };
      return {
        first: async () => (fail(), countRow),
        all: async () => ({ results: columns.map((column_name) => ({ column_name })) }),
      };
    },
  };
  return { db, sqls };
}

describe("countIndexedWaterSites schema tolerance (KON-58)", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("uses the checked-in column names when they exist, with one query", async () => {
    const { db, sqls } = fakeDb(["source_key", "row_count", "updated_at"], { count: 1414 });
    state.db = db;
    await expect(countIndexedWaterSites()).resolves.toBe(1414);
    expect(sqls).toHaveLength(1);
  });

  it("falls back to key / record_count / last_ingested_at when row_count does not exist", async () => {
    const { db, sqls } = fakeDb(["id", "key", "name", "record_count", "last_ingested_at"], { count: "1414" });
    state.db = db;
    await expect(countIndexedWaterSites()).resolves.toBe(1414);
    const last = sqls.at(-1)!;
    expect(last).toMatch(/record_count AS count/);
    expect(last).toMatch(/\bkey IN \(/);
    expect(last).toMatch(/ORDER BY last_ingested_at DESC NULLS LAST/);
  });

  it("reports 0 when the registry has no water row", async () => {
    state.db = fakeDb(["key", "record_count", "last_ingested_at"], null).db;
    await expect(countIndexedWaterSites()).resolves.toBe(0);
  });

  it("fails closed, with the original error, when the table matches neither naming", async () => {
    state.db = fakeDb(["id", "foo"], null).db;
    await expect(countIndexedWaterSites()).rejects.toThrow(/row_count/);
  });

  it("does not swallow errors that are not a missing column", async () => {
    state.db = {
      prepare: () => ({ first: async () => { throw new Error("connection terminated"); }, all: async () => ({ results: [] }) }),
    };
    await expect(countIndexedWaterSites()).rejects.toThrow(/connection terminated/);
  });
});
