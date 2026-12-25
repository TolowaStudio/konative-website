import { describe, expect, it, vi } from "vitest";
import { createEmptyIntelDb } from "./sqliteD1";

/** The checked-in schema is exercised with real SQL, so the registry query cannot drift from d1/migrations. */
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db/client", () => ({
  getD1: async () => state.db,
  rethrowD1OperationFailure: (_op: string, error: unknown) => {
    throw error;
  },
}));
import { countIndexedWaterSites } from "../queries/data-sources";

describe("countIndexedWaterSites on the checked-in schema (real SQL)", () => {
  it("returns the newest water registry count, including the usgs_nwis key the seed script writes", async () => {
    const db = createEmptyIntelDb();
    state.db = db;
    await db.prepare("INSERT INTO data_sources (id, source_key, row_count, updated_at) VALUES ('1','usgs_nwis',1414,'2026-12-01T00:00:00'),('2','other',9,'2026-12-02T00:00:00')").run();
    await expect(countIndexedWaterSites()).resolves.toBe(1414);
  });
});
