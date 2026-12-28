/**
 * The two queue ingest routes bundle web/scripts code, so they need the same proof as
 * web/src: they write to the site's own Postgres and report failure. Real routes and real
 * SQL on a real Postgres engine (PGlite); only the upstream feeds and Sanity are faked.
 */
import { PGlite } from "@electric-sql/pglite";
import type { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({
  pg: null as unknown as PGlite,
  down: false,
  upsertProject: vi.fn(async (..._args: unknown[]) => "created"),
}));

vi.mock("@/lib/db/postgres", () => {
  const query = async (sql: string, params?: unknown[]) => {
    if (holder.down) throw new Error("connect ECONNREFUSED");
    const { rows, affectedRows } = await holder.pg.query(sql, params);
    return { rows, rowCount: affectedRows ?? rows.length };
  };
  return {
    getPostgresPool: () => ({ query, connect: async () => ({ query, release: () => undefined }) }),
    closePostgresPool: async () => undefined,
  };
});
vi.mock("@/lib/projectIngestion", () => ({
  getSanityWriteClient: () => ({}),
  upsertProject: holder.upsertProject,
}));

import { GET as promoteQueue } from "../../../../ingest-canada-queue/route";
import { GET as ingestQueue } from "../route";

const request = (token?: string) =>
  new Request("http://localhost/", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }) as unknown as NextRequest;

const IESO_ROW = {
  Queue: "1", Applicant: "A", Name: "Toronto Data Centre", CaaId: 7, CaaIdAndDate: "", Location: "Toronto",
  Type: "Load", Size: "120 MW", ProposedInServiceDate: "2028-01-01", SiaStatus: "Active", ReportLinks: "", Committed: "",
};

beforeAll(async () => {
  holder.pg = new PGlite();
  // The live table (migration 20260427154500) without its PostGIS column, which nothing here reads.
  await holder.pg.exec(`CREATE TABLE interconnection_queue (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), authority text NOT NULL, source_id text NOT NULL,
    project_name text NOT NULL, capacity_mw numeric NOT NULL DEFAULT 0, resource_type text NOT NULL,
    study_phase text NOT NULL, queue_date date NOT NULL, expected_cod date, poi_name text,
    poi_lat double precision, poi_lng double precision, source_url text NOT NULL,
    last_updated timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}',
    UNIQUE (authority, source_id))`);
}, 30_000);
afterAll(() => holder.pg.close());

beforeEach(async () => {
  holder.down = false;
  holder.upsertProject.mockClear();
  await holder.pg.exec("TRUNCATE interconnection_queue");
  vi.stubEnv("CRON_SECRET", "test-cron");
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).includes("ieso.ca")
      ? new Response(JSON.stringify([IESO_ROW]))
      : new Response("<html></html>"),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/v1/queue/ingest", () => {
  it("writes the queue to Postgres, and a second run updates instead of duplicating", async () => {
    for (let run = 0; run < 2; run++) {
      const res = await ingestQueue(request("test-cron"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, attempted: 1, insertedOrUpdated: 1, authorities: { IESO: 1 } });
    }
    const { rows } = await holder.pg.query("SELECT authority, source_id, capacity_mw::float8 AS mw FROM interconnection_queue");
    expect(rows).toEqual([{ authority: "IESO", source_id: "7", mw: 120 }]);
  });

  it("returns 500 when the database is down", async () => {
    holder.down = true;
    const res = await ingestQueue(request("test-cron"));
    expect(res.status).toBe(500);
    expect((await res.json()).ok).toBe(false);
  });

  it("refuses a caller without the cron secret and writes nothing", async () => {
    expect((await ingestQueue(request())).status).toBe(401);
    expect((await holder.pg.query("SELECT 1 FROM interconnection_queue")).rows).toEqual([]);
  });
});

describe("GET /api/ingest-canada-queue", () => {
  it("ingests, then promotes the data center rows it reads back from Postgres", async () => {
    const res = await promoteQueue(request("test-cron"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, queueUpserted: 1, promoted: 1, created: 1 });
    expect(holder.upsertProject).toHaveBeenCalledOnce();
    expect(JSON.stringify(holder.upsertProject.mock.calls[0][1])).toContain("Toronto Data Centre");
  });

  it("returns 500 and promotes nothing when the database is down", async () => {
    holder.down = true;
    expect((await promoteQueue(request("test-cron"))).status).toBe(500);
    expect(holder.upsertProject).not.toHaveBeenCalled();
  });
});
