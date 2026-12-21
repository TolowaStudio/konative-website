/**
 * Fail-closed proof for /api/v1/health: the real route and the real count queries
 * run against a real initialised-but-empty database (d1/migrations applied, zero rows).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyIntelDb, type SqliteTestDb } from "@/lib/db/__tests__/sqliteD1";

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/client")>()),
  getD1: async () => holder.db,
}));
vi.mock("@sanity/client", () => ({
  createClient: () => ({
    fetch: async () => ({ articleCount: 4, feedCount: 2, dealCount: 1 }),
  }),
}));

import { GET } from "../route";

let db: SqliteTestDb;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  db = createEmptyIntelDb();
  holder.db = db;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  db.close();
  errorSpy.mockRestore();
});

function seedAllRequiredTables() {
  db.insert("dc_facilities", [{ id: "f1", name: "F1" }]);
  db.insert("generation_pipeline", [{ id: "g1", plant_id: "p1" }]);
  db.insert("network_facilities", [{ id: "n1", pdb_id: 1 }]);
}

describe("GET /api/v1/health against a real database", () => {
  it("returns 503 (not 200 with zero counts) for an initialised, empty database", async () => {
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("intel tables empty");
    expect(body.emptyTables).toEqual(["dc_facilities", "generation_pipeline", "network_facilities"]);
    expect(body.facilitiesScored).toBe(0);
  });

  it("still returns 503 when the driver reports COUNT(*) as the string '0' (Cloud SQL / node-postgres)", async () => {
    holder.db = {
      prepare: (sql: string) => {
        const inner = db.prepare(sql);
        return {
          ...inner,
          first: async () => {
            const row = await inner.first<Record<string, unknown>>();
            return row && "count" in row ? { ...row, count: String(row.count) } : row;
          },
        };
      },
    };
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).emptyTables).toHaveLength(3);
  });

  it("returns 503 naming only the table that is empty", async () => {
    seedAllRequiredTables();
    db.raw.exec("DELETE FROM network_facilities");
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).emptyTables).toEqual(["network_facilities"]);
  });

  it("returns 503 when a table is missing (schema never applied)", async () => {
    seedAllRequiredTables();
    db.raw.exec("DROP TABLE generation_pipeline");
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/dependency unavailable/);
  });

  it("returns 200 with the real counts when every required table has rows", async () => {
    seedAllRequiredTables();
    db.insert("dc_facilities", [{ id: "f2", name: "F2" }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      facilitiesScored: 2,
      generatorsTracked: 1,
      networkNodesIndexed: 1,
      waterSitesIndexed: 0,
    });
  });
});
