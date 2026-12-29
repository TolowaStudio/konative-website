/**
 * GET /api/ingest-eia860m (KON-79) end to end: a fake eia.gov and Zenodo behind `fetch`,
 * real workbook and zip bytes, and a real Postgres engine (PGlite).
 */
import { crc32, deflateRawSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import * as XLSX from "xlsx";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ pg: null as unknown as PGlite }));

vi.mock("../postgres", () => {
  const query = async (sql: string, params?: unknown[]) => {
    const { rows, affectedRows } = await holder.pg.query(sql, params);
    return { rows, rowCount: affectedRows ?? rows.length };
  };
  return {
    getPostgresPool: () => ({ query, connect: async () => ({ query, release: () => undefined }) }),
    closePostgresPool: async () => undefined,
  };
});

import { GET } from "../../../app/(frontend)/api/ingest-eia860m/route";

const HEADER = [
  "Entity Name", "Plant ID", "Plant Name", "Plant State", "County", "Balancing Authority Code",
  "Nameplate Capacity (MW)", "Technology", "Planned Operation Month", "Planned Operation Year", "Status",
  "Latitude", "Longitude",
];

function workbook(month: string, plant: string): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([
    [`Inventory of Planned Generators as of ${month}`],
    [],
    HEADER,
    ["Co", 1, plant, "WA", "King", "BPAT", 10, "Batteries", 3, 2027, "(P)", 47.6, -122.3],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Planned");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

/** A deflated zip, members in the order given. */
function zip(files: [string, Buffer][]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(data), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), packed);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const EIA_PAGE = "https://www.eia.gov/electricity/data/eia860m/";
const EIA_FILE = "https://www.eia.gov/electricity/data/eia860m/xls/december_generator2026.xlsx";
const ZENODO_RECORD = "https://zenodo.org/api/records/4281336";
const ZIP_URL = "https://zenodo.org/api/records/2/files/eia860m-2026.zip/content";

interface Upstream {
  eiaStatus?: number;
  eiaMonth?: string;
  zenodoStatus?: number;
  zenodoMonth?: string;
  ignoreRange?: boolean;
}

/** Returns the `Range` header of every request made for the archive. */
function upstream(opts: Upstream = {}): (string | null)[] {
  const ranges: (string | null)[] = [];
  const archive = zip([
    ["eia860m-2026-01.xlsx", workbook("January 2026", "Old Plant")],
    ["eia860m-2026-12.xlsx", workbook(opts.zenodoMonth ?? "December 2026", "Zenodo Plant")],
  ]);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    expect(headers.get("user-agent")).toMatch(/^konative-ingest\//);
    if (url === EIA_PAGE) {
      return new Response('<a href="/electricity/data/eia860m/xls/december_generator2026.xlsx">XLS</a>', {
        status: opts.eiaStatus ?? 200,
      });
    }
    if (url === EIA_FILE) return new Response(new Uint8Array(workbook(opts.eiaMonth ?? "December 2026", "EIA Plant")));
    if (url === ZENODO_RECORD) {
      const files = [
        { key: "eia860m-2025.zip", size: 1, links: { self: "https://zenodo.org/wrong-year" } },
        { key: "eia860m-2026.zip", size: archive.length, links: { self: ZIP_URL } },
      ];
      return new Response(JSON.stringify({ files }), { status: opts.zenodoStatus ?? 200 });
    }
    if (url === ZIP_URL) {
      const range = headers.get("range");
      ranges.push(range);
      const [, start, end] = /bytes=(\d+)-(\d+)/.exec(range ?? "") ?? [];
      if (opts.ignoreRange || !start) return new Response(new Uint8Array(archive));
      return new Response(new Uint8Array(archive.subarray(Number(start), Number(end) + 1)), { status: 206 });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  return ranges;
}

async function call(authorization = "Bearer cron-token") {
  const response = await GET(
    new NextRequest("https://konative.com/api/ingest-eia860m", { headers: { authorization } }),
  );
  return { status: response.status, body: await response.json() };
}

async function tables() {
  const plants = await holder.pg.query<{ plant_name: string }>("SELECT plant_name FROM generation_pipeline");
  const source = await holder.pg.query("SELECT url, notes, record_count FROM data_sources WHERE key = 'eia_860m'");
  return { plants: plants.rows.map((r) => r.plant_name), source: source.rows[0] };
}

const UNTOUCHED = { plants: ["Live Plant"], source: { url: EIA_PAGE, notes: "Monthly Excel", record_count: 1 } };

beforeAll(async () => {
  holder.pg = new PGlite();
  await holder.pg.exec(`
    CREATE TABLE data_sources (id bigserial PRIMARY KEY, key text UNIQUE NOT NULL, name text NOT NULL, url text,
      source_type text, last_ingested_at timestamptz, record_count integer DEFAULT 0, notes text);
    CREATE TABLE generation_pipeline (id bigserial PRIMARY KEY, plant_id text, plant_name text, utility_name text,
      state text, county text, technology text, capacity_mw numeric, planned_year integer, planned_month integer,
      status_code text, balancing_authority text, location text);
  `);
}, 30_000);
afterAll(() => holder.pg.close());

beforeEach(async () => {
  // The live state: November 2026 rows, no month recorded.
  await holder.pg.exec(`
    TRUNCATE data_sources, generation_pipeline;
    INSERT INTO generation_pipeline (plant_name) VALUES ('Live Plant');
    INSERT INTO data_sources (key, name, url, notes, record_count)
      VALUES ('eia_860m', 'EIA-860M Planned Generators', '${EIA_PAGE}', 'Monthly Excel', 1);
  `);
  vi.stubEnv("CRON_SECRET", "cron-token");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/ingest-eia860m", () => {
  it("answers 401 without the bearer, and makes no request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await call("Bearer wrong")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(await tables()).toEqual(UNTOUCHED);
  });

  it("loads the eia.gov workbook and records its month and source", async () => {
    const ranges = upstream();
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, skipped: false, month: "2026-12", source: "eia.gov", rows: 1 });
    expect(ranges).toEqual([]);
    expect(await tables()).toEqual({
      plants: ["EIA Plant"],
      source: { url: EIA_FILE, notes: "workbook_month=2026-12; source=eia.gov", record_count: 1 },
    });
  });

  it("falls back to Zenodo on a 403, reading only ranges of the archive", async () => {
    const ranges = upstream({ eiaStatus: 403 });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ month: "2026-12", source: "zenodo", failures: [{ source: "eia.gov", status: 403 }] });
    expect(ranges.length).toBeGreaterThan(0);
    for (const range of ranges) expect(range).toMatch(/^bytes=\d+-\d+$/);
    expect(await tables()).toEqual({
      plants: ["Zenodo Plant"],
      source: {
        url: `${ZIP_URL}#eia860m-2026-12.xlsx`,
        notes: "workbook_month=2026-12; source=zenodo",
        record_count: 1,
      },
    });
  });

  it("answers 5xx naming both sources and their statuses, and writes nothing", async () => {
    upstream({ eiaStatus: 403, zenodoStatus: 503 });
    const { status, body } = await call();
    expect(status).toBe(502);
    expect(body.sources).toMatchObject([
      { source: "eia.gov", status: 403 },
      { source: "zenodo", status: 503 },
    ]);
    expect(body.error).toMatch(/eia\.gov \(HTTP 403\).*zenodo \(HTTP 503\)/);
    expect(console.error).toHaveBeenCalled();
    expect(await tables()).toEqual(UNTOUCHED);
  });

  it("does not take a whole archive when a range is ignored", async () => {
    upstream({ eiaStatus: 403, ignoreRange: true });
    const { status, body } = await call();
    expect(status).toBe(502);
    expect(body.sources[1].error).toMatch(/not honoured/);
    expect(await tables()).toEqual(UNTOUCHED);
  });

  it("answers 5xx and writes nothing when neither workbook names a month", async () => {
    upstream({ eiaMonth: "soon", zenodoMonth: "later" });
    const { status, body } = await call();
    expect(status).toBe(502);
    expect(body.error).toMatch(/names no month/);
    expect(await tables()).toEqual(UNTOUCHED);
  });

  it("skips a month older than the unrecorded live one (2026-11)", async () => {
    upstream({ eiaStatus: 403, zenodoMonth: "October 2026" });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ skipped: true, month: "2026-10" });
    expect(body.reason).toMatch(/older than the loaded 2026-11/);
    expect(await tables()).toEqual(UNTOUCHED);
  });

  it("reloads the same month, then refuses an older one than it recorded", async () => {
    upstream({ eiaMonth: "November 2026" });
    expect((await call()).body.skipped).toBe(false);
    upstream();
    expect((await call()).body.skipped).toBe(false);
    upstream({ eiaMonth: "November 2026" });
    expect((await call()).body).toMatchObject({ skipped: true, month: "2026-11" });
    expect((await tables()).source).toMatchObject({ notes: "workbook_month=2026-12; source=eia.gov" });
  });

  it("keeps the old rows and month if recording the ingest fails", async () => {
    upstream();
    await holder.pg.exec("ALTER TABLE data_sources ADD CONSTRAINT no_record CHECK (last_ingested_at IS NULL)");
    try {
      expect((await call()).status).toBe(500);
      expect(await tables()).toEqual(UNTOUCHED);
    } finally {
      await holder.pg.exec("ALTER TABLE data_sources DROP CONSTRAINT no_record");
    }
  });
});
