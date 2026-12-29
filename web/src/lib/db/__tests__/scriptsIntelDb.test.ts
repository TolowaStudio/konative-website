/**
 * The seed / ingest scripts' database helper (web/scripts/lib/intel-db.ts), run against a
 * real Postgres engine (PGlite) holding the live table definitions from
 * web/scripts/migrations/001. SQLite cannot run this SQL.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ pg: null as unknown as PGlite, ended: 0 }));

vi.mock("../postgres", () => {
  const query = async (sql: string, params?: unknown[]) => {
    const { rows, affectedRows } = await holder.pg.query(sql, params);
    return { rows, rowCount: affectedRows ?? rows.length };
  };
  return {
    getPostgresPool: () => ({ query, connect: async () => ({ query, release: () => undefined }) }),
    closePostgresPool: async () => {
      holder.ended += 1;
    },
  };
});

import {
  insertRows,
  recordIngest,
  replaceAllRows,
  runScript,
  selectRows,
  updateRows,
  upsertRows,
} from "../../../../scripts/lib/intel-db";

const LIVE_SCHEMA = join(import.meta.dirname, "../../../../scripts/migrations/001_konative_intelligence_tables.sql");

beforeAll(async () => {
  holder.pg = new PGlite();
  // 001 has row-level-security policies that call auth.role(), which only its original host provides.
  await holder.pg.exec("CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS 'SELECT NULL::text';");
  await holder.pg.exec(readFileSync(LIVE_SCHEMA, "utf8"));
  await holder.pg.exec(`
    CREATE TABLE data_sources (id bigserial PRIMARY KEY, key text UNIQUE NOT NULL, name text NOT NULL,
      last_ingested_at timestamptz, record_count integer DEFAULT 0, notes text);
    CREATE TABLE places (id bigserial PRIMARY KEY, name text NOT NULL, at point, tags text[], active boolean DEFAULT true);
  `);
}, 30_000);
afterAll(() => holder.pg.close());
beforeEach(async () => {
  await holder.pg.exec("TRUNCATE tbcp_awards, connectivity_signals, commission_statements, data_sources, places");
});

const award = (slug: string, extra: object = {}) => ({ slug, grantee_name: slug.toUpperCase(), ...extra });

describe("upsertRows", () => {
  it("updates existing rows, keeps columns it was not given, and round-trips JSON and numeric types", async () => {
    await upsertRows("tbcp_awards", [award("a", { state: "WA", award_amount_usd: 1.5, raw_properties: { ZIP: "98101" } })], { onConflict: "slug" });
    await updateRows("tbcp_awards", { outreach_status: "outreach_sent" }, { column: "slug", matches: ["a"] });
    await upsertRows("tbcp_awards", [award("a", { state: "OR", lat: "45.5" }), award("b")], { onConflict: "slug" });

    const rows = await selectRows(
      "SELECT slug, state, lat, award_amount_usd, raw_properties, outreach_status FROM tbcp_awards ORDER BY slug",
    );
    expect(rows).toEqual([
      { slug: "a", state: "OR", lat: 45.5, award_amount_usd: 1.5, raw_properties: { ZIP: "98101" }, outreach_status: "outreach_sent" },
      { slug: "b", state: null, lat: null, award_amount_usd: null, raw_properties: null, outreach_status: "not_started" },
    ]);
  });

  it("leaves known rows alone with ignoreDuplicates and returns only the new ones", async () => {
    const signal = (id: string, description: string) => ({
      signal_id: id, source: "ntia_tbcp", entity_name: "E", signal_type: "tbcp_award", description, raw_data: { id },
    });
    const opts = { onConflict: "signal_id", ignoreDuplicates: true };
    await upsertRows("connectivity_signals", [signal("s1", "first")], opts);
    const written = await upsertRows("connectivity_signals", [signal("s1", "changed"), signal("s2", "new")], opts);

    expect(written.map((r) => r.signal_id)).toEqual(["s2"]);
    expect(await selectRows("SELECT description FROM connectivity_signals ORDER BY signal_id")).toEqual([
      { description: "first" },
      { description: "new" },
    ]);
  });

  it("matches the commission dedup index, which is on expressions", async () => {
    const onConflict = "statement_month, provider, coalesce(customer_name, ''), coalesce(service_description, '')";
    const line = (usd: number) => ({ statement_month: "2026-11", provider: "Zayo", customer_name: null, service_description: "DIA", commission_amount_usd: usd, alert_flag: false });
    await upsertRows("commission_statements", [line(10)], { onConflict });
    await upsertRows("commission_statements", [line(12)], { onConflict });
    expect(await selectRows("SELECT commission_amount_usd, alert_flag FROM commission_statements")).toEqual([
      { commission_amount_usd: 12, alert_flag: false },
    ]);
  });

  it("writes every row of a load larger than one batch", async () => {
    const rows = Array.from({ length: 450 }, (_, i) => award(`t${i}`));
    expect(await upsertRows("tbcp_awards", rows, { onConflict: "slug" })).toHaveLength(450);
  });

  it("writes nothing when a later batch is rejected", async () => {
    const rows = [...Array.from({ length: 250 }, (_, i) => award(`t${i}`)), { slug: "bad", grantee_name: null }];
    await expect(upsertRows("tbcp_awards", rows, { onConflict: "slug" })).rejects.toThrow(/grantee_name/);
    expect(await selectRows("SELECT slug FROM tbcp_awards")).toEqual([]);
  });
});

describe("insertRows", () => {
  it("coerces text and array columns, applies defaults and returns the stored row", async () => {
    const [row] = await insertRows("places", [{ name: "A", at: "(1,2)", tags: ["x", "y, z"] }]);
    expect(row).toMatchObject({ name: "A", at: "(1,2)", tags: ["x", "y, z"], active: true });
    expect(row.id).toEqual(expect.any(Number));
  });

  it("rejects a table or column name that is not a plain identifier", async () => {
    await expect(insertRows("places; DROP TABLE places", [{ name: "A" }])).rejects.toThrow(/identifier/);
    await expect(insertRows("places", [{ 'name") SELECT 1 --': "A" }])).rejects.toThrow(/identifier/);
  });
});

describe("replaceAllRows", () => {
  const names = () => selectRows<{ name: string }>("SELECT name FROM places ORDER BY name").then((r) => r.map((x) => x.name));

  it("swaps the contents", async () => {
    await insertRows("places", [{ name: "old" }]);
    expect(await replaceAllRows("places", [{ name: "new1" }, { name: "new2" }])).toBe(2);
    expect(await names()).toEqual(["new1", "new2"]);
  });

  it("keeps the old rows when the load fails part-way", async () => {
    await insertRows("places", [{ name: "old" }]);
    await expect(replaceAllRows("places", [{ name: "new" }, { name: null }])).rejects.toThrow();
    expect(await names()).toEqual(["old"]);
  });

  it("refuses to empty the table when the source returned nothing", async () => {
    await insertRows("places", [{ name: "old" }]);
    await expect(replaceAllRows("places", [])).rejects.toThrow(/zero rows/);
    expect(await names()).toEqual(["old"]);
  });
});

describe("updateRows and recordIngest", () => {
  it("updates only the matched rows, by uuid or bigint id", async () => {
    const [a, b] = await insertRows("places", [{ name: "a" }, { name: "b" }]);
    expect(await updateRows("places", { active: false }, { column: "id", matches: [b.id] })).toBe(1);
    expect(await selectRows("SELECT name, active FROM places ORDER BY id")).toEqual([
      { name: "a", active: true },
      { name: "b", active: false },
    ]);
    const [stored] = await upsertRows("tbcp_awards", [award("u")], { onConflict: "slug" });
    expect(await updateRows("tbcp_awards", { state: "WA" }, { column: "id", matches: [stored.id] })).toBe(1);
    expect(await updateRows("places", { active: true }, { column: "id", matches: [] })).toBe(0);
    expect(a.id).not.toBe(b.id);
  });

  it("creates then refreshes a source's registry row, keeping its notes", async () => {
    await recordIngest({ key: "im3", name: "IM3" }, 3);
    await updateRows("data_sources", { notes: "keep" }, { column: "key", matches: ["im3"] });
    await recordIngest({ key: "im3", name: "IM3" }, 7);
    expect(await selectRows("SELECT key, record_count, notes FROM data_sources")).toEqual([
      { key: "im3", record_count: 7, notes: "keep" },
    ]);
  });
});

describe("runScript", () => {
  it("reports a failure as exit code 1 and always closes the pool", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const before = process.exitCode;
    const ended = holder.ended;
    try {
      await runScript(async () => {
        await selectRows("SELECT 1 FROM no_such_table");
      });
      expect(process.exitCode).toBe(1);
      expect(holder.ended).toBe(ended + 1);
      expect(String(errorSpy.mock.calls[0])).toMatch(/no_such_table/);
    } finally {
      process.exitCode = before;
      errorSpy.mockRestore();
    }
  });
});
