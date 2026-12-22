import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * KON-6 live-Postgres compatibility regression tests.
 *
 * The live Cloud Run DATABASE_URI points at the pre-migration Postgres schema
 * while checked-in migrations (web/d1/migrations and web/db/migrations) use the
 * normalized schema. Every query module must work on both schemas, coerce
 * node-postgres NUMERIC strings to numbers, and still fail closed on unknown
 * schemas or real database errors.
 */
const state = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/client", () => ({
  getD1: async () => state.db,
  rethrowD1OperationFailure: (_op: string, error: unknown) => {
    throw error;
  },
}));

import {
  queryIntelArticleCategoryCounts,
  queryRecentIntelArticles,
} from "../queries/intel-articles";
import { queryFeedSources } from "../queries/feed-sources";
import { mapDealForApi, queryInvestmentDeals } from "../queries/investment-deals";
import { queryDcFacilityWithScores } from "../queries/dc-projects";
import { queryDcFacilitiesMap } from "../queries/dc-facilities";
import { queryNetworkFacilitiesMap } from "../queries/network-facilities";
import { queryGenerationPipelineMap } from "../queries/generation-pipeline";
import {
  queryActiveSponsorshipPlacement,
  querySponsorshipPlacements,
} from "../queries/sponsorship";
import { queryTbcpAwardBySlug } from "../queries/tbcp";
import { queryGenerationPipelineByState } from "../queries/market-intel";

interface ExecutedCall {
  sql: string;
  binds: unknown[];
}

type ColumnSpec = Record<string, Record<string, string>>;

function makeFakePgDb(opts: {
  relations?: ColumnSpec;
  onQuery: (sql: string, binds: unknown[]) => unknown[] | Record<string, unknown> | null;
}) {
  const calls: ExecutedCall[] = [];
  const db = {
    prepare(sql: string) {
      const call: ExecutedCall = { sql, binds: [] };
      const stmt = {
        bind(...binds: unknown[]) {
          call.binds = binds;
          return stmt;
        },
        async all() {
          calls.push({ ...call });
          if (sql.includes("information_schema.columns")) {
            const rel = String(call.binds[0] ?? "");
            const cols = opts.relations?.[rel] ?? {};
            return {
              results: Object.entries(cols).map(([column_name, data_type]) => ({
                column_name,
                data_type,
              })),
            };
          }
          const out = opts.onQuery(sql, call.binds);
          return { results: Array.isArray(out) ? out : out ? [out] : [] };
        },
        async first() {
          calls.push({ ...call });
          const out = opts.onQuery(sql, call.binds);
          if (Array.isArray(out)) return out[0] ?? null;
          return out ?? null;
        },
        async run() {
          calls.push({ ...call });
          return { meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
  return { db, calls };
}

function pgError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("KON-6 legacy Postgres schema compatibility", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  describe("market_intel_articles (boolean is_published)", () => {
    it("retries with IS TRUE on Postgres 42883 boolean = integer error", async () => {
      const { db, calls } = makeFakePgDb({
        onQuery(sql) {
          if (sql.includes("is_published = 1")) {
            throw pgError("operator does not exist: boolean = integer", "42883");
          }
          if (sql.includes("GROUP BY category")) {
            return [{ category: "power_grid", count: "4" }];
          }
          return [
            {
              id: 101,
              title: "Grid Update",
              source_name: "Wire",
              category: "power_grid",
              published_at: new Date("2026-12-20T00:00:00.000Z"),
              url: "https://example.test/grid",
            },
          ];
        },
      });
      state.db = db;

      const articles = await queryRecentIntelArticles(10);
      expect(articles).toEqual([
        {
          id: "101",
          title: "Grid Update",
          source_name: "Wire",
          category: "power_grid",
          published_at: "2026-12-20T00:00:00.000Z",
          url: "https://example.test/grid",
        },
      ]);
      expect(calls.some((c) => c.sql.includes("WHERE is_published IS TRUE"))).toBe(true);

      const counts = await queryIntelArticleCategoryCounts();
      expect(counts).toEqual([{ category: "power_grid", count: 4 }]);
    });

    it("fails closed on non-mismatch errors", async () => {
      state.db = makeFakePgDb({
        onQuery() {
          throw pgError('relation "market_intel_articles" does not exist', "42P01");
        },
      }).db;

      await expect(queryRecentIntelArticles(10)).rejects.toThrow(/does not exist/);
      await expect(queryIntelArticleCategoryCounts()).rejects.toThrow(/does not exist/);
    });
  });

  describe("feed_sources (source_type + error_count + boolean is_active)", () => {
    it("adapts when lane does not exist and preserves real error_count", async () => {
      const { db, calls } = makeFakePgDb({
        relations: {
          feed_sources: {
            id: "uuid",
            name: "text",
            url: "text",
            source_type: "text",
            is_active: "boolean",
            last_fetched_at: "timestamp with time zone",
            error_count: "integer",
          },
        },
        onQuery(sql) {
          if (sql.includes("lane")) {
            throw pgError('column "lane" does not exist', "42703");
          }
          return [
            {
              id: "f-1",
              name: "Utility Dive",
              source_type: "rss",
              is_active: true,
              last_fetched_at: new Date("2026-12-21T12:00:00.000Z"),
              error_count: 2,
            },
          ];
        },
      });
      state.db = db;

      const feeds = await queryFeedSources();
      expect(feeds).toEqual([
        {
          id: "f-1",
          name: "Utility Dive",
          source_type: "rss",
          is_active: true,
          last_fetched_at: "2026-12-21T12:00:00.000Z",
          error_count: 2,
        },
      ]);
      expect(calls.at(-1)?.sql).toContain("source_type");
      expect(calls.at(-1)?.sql).toContain("error_count");
    });

    it("fails closed when neither lane nor source_type exists", async () => {
      state.db = makeFakePgDb({
        relations: { feed_sources: { id: "text", name: "text" } },
        onQuery() {
          throw pgError('column "lane" does not exist', "42703");
        },
      }).db;

      await expect(queryFeedSources()).rejects.toThrow(/lane/);
    });
  });

  describe("investment_deals (entity_name / deal_value_usd / direct category)", () => {
    it("adapts on column title missing, filters category in SQL, and coerces NUMERIC strings", async () => {
      const { db, calls } = makeFakePgDb({
        relations: {
          investment_deals: {
            id: "uuid",
            entity_name: "text",
            deal_type: "text",
            deal_value_usd: "numeric",
            status: "text",
            category: "text",
            power_capacity_mw: "numeric",
            summary: "text",
          },
        },
        onQuery(sql) {
          if (/\btitle\b/.test(sql)) {
            throw pgError('column "title" does not exist', "42703");
          }
          if (sql.includes("COUNT(*)")) {
            return { count: "1" };
          }
          return [
            {
              id: "d-1",
              entity_name: "HUMAIN / PIF",
              deal_type: "Joint Venture",
              deal_value_usd: "1900000000",
              status: "announced",
              category: "saudi_gulf",
              power_capacity_mw: "1900",
              summary: "Saudi AI infrastructure platform",
            },
          ];
        },
      });
      state.db = db;

      const result = await queryInvestmentDeals({
        category: "saudi_gulf",
        entityName: "Humain",
        status: "announced",
      });
      expect(result.total).toBe(1);
      expect(result.deals).toHaveLength(1);
      expect(mapDealForApi(result.deals[0])).toMatchObject({
        id: "d-1",
        entity_name: "HUMAIN / PIF",
        title: "HUMAIN / PIF",
        deal_value_usd: 1_900_000_000,
        amount_usd: 1_900_000_000,
        category: "saudi_gulf",
        power_capacity_mw: 1900,
        description: "Saudi AI infrastructure platform",
      });

      const selectCall = calls.at(-1)!;
      expect(selectCall.sql).toContain("LOWER(entity_name) LIKE ?");
      expect(selectCall.sql).toContain("category = ?");
      expect(selectCall.sql).toContain("ORDER BY deal_value_usd IS NULL, deal_value_usd DESC, id");
      expect(selectCall.binds).toEqual(["announced", "%humain%", "saudi_gulf", 50, 0]);
    });

    it("fails closed when neither title nor entity_name exists", async () => {
      state.db = makeFakePgDb({
        relations: { investment_deals: { id: "uuid", foo: "text" } },
        onQuery() {
          throw pgError('column "title" does not exist', "42703");
        },
      }).db;

      await expect(queryInvestmentDeals()).rejects.toThrow(/title/);
    });
  });

  describe("dc_facilities detail (no raw_data + NUMERIC scores + 22P02)", () => {
    it("reads direct columns on legacy schema and coerces string coordinates to numbers", async () => {
      const { db } = makeFakePgDb({
        relations: {
          dc_facilities: {
            id: "bigint",
            name: "text",
            operator: "text",
            city: "text",
            state: "text",
            county: "text",
            country: "text",
            sqft: "integer",
            capacity_mw: "numeric",
            status: "text",
            facility_type: "text",
            source_url: "text",
            source: "text",
            ingested_at: "timestamp with time zone",
          },
        },
        onQuery(sql) {
          if (sql.includes("raw_data")) {
            throw pgError('column "raw_data" does not exist', "42703");
          }
          if (sql.includes("dc_availability_scores")) {
            return {
              availability_score: "82",
              power_score: "30",
              water_score: "15",
              fiber_score: "12",
              land_score: "10",
              permitting_score: "8",
              momentum_score: "7",
              lat: "39.0438",
              lng: "-77.4874",
            };
          }
          return {
            id: 72,
            name: "Ashburn Campus",
            operator: "Equinix",
            city: "Ashburn",
            state: "VA",
            county: "Loudoun",
            country: "US",
            sqft: 250000,
            capacity_mw: "120.5",
            status: "operational",
            facility_type: "colocation",
            source_url: "https://example.test/72",
            source: "im3",
            ingested_at: new Date("2026-04-26T00:00:00.000Z"),
          };
        },
      });
      state.db = db;

      const out = await queryDcFacilityWithScores("72");
      expect(out?.facility).toEqual({
        id: "72",
        name: "Ashburn Campus",
        operator: "Equinix",
        city: "Ashburn",
        state: "VA",
        county: "Loudoun",
        country: "US",
        sqft: 250000,
        capacity_mw: 120.5,
        status: "operational",
        facility_type: "colocation",
        source_url: "https://example.test/72",
        source: "im3",
        ingested_at: "2026-04-26T00:00:00.000Z",
      });
      expect(out?.scores?.lat).toBe(39.0438);
      expect(out?.scores?.lng).toBe(-77.4874);
      expect(out?.scores?.lat?.toFixed(4)).toBe("39.0438");
    });

    it("keeps missing or unreadable coordinates null instead of inventing (0, 0)", async () => {
      const { db } = makeFakePgDb({
        onQuery(sql) {
          if (sql.includes("dc_availability_scores")) {
            return { availability_score: "82", lat: null, lng: "not-a-number" };
          }
          return { id: 72, name: "Ashburn Campus", raw_data: null };
        },
      });
      state.db = db;

      const out = await queryDcFacilityWithScores("72");
      expect(out?.scores?.availability_score).toBe(82);
      expect(out?.scores?.lat).toBeNull();
      expect(out?.scores?.lng).toBeNull();
    });

    it("returns null on Postgres 22P02 invalid bigint id syntax", async () => {
      state.db = makeFakePgDb({
        onQuery() {
          throw pgError('invalid input syntax for type bigint: "dcProject.1"', "22P02");
        },
      }).db;

      await expect(queryDcFacilityWithScores("dcProject.1")).resolves.toBeNull();
    });
  });

  describe("map-data PostGIS views and location projection", () => {
    it("falls back to *_map views when lat does not exist on base tables", async () => {
      const { db, calls } = makeFakePgDb({
        relations: {
          dc_facilities_map: {
            id: "bigint",
            name: "text",
            operator: "text",
            city: "text",
            state: "text",
            country: "text",
            status: "text",
            capacity_mw: "numeric",
            facility_type: "text",
            source: "text",
            source_url: "text",
            lat: "double precision",
            lng: "double precision",
          },
          network_facilities_map: {
            pdb_id: "integer",
            name: "text",
            org_name: "text",
            city: "text",
            state: "text",
            country: "text",
            net_count: "integer",
            ix_count: "integer",
            carrier_count: "integer",
            status: "text",
            lat: "double precision",
            lng: "double precision",
          },
          generation_pipeline_map: {
            plant_id: "text",
            plant_name: "text",
            utility_name: "text",
            state: "text",
            county: "text",
            technology: "text",
            capacity_mw: "numeric",
            planned_year: "integer",
            status_code: "text",
            balancing_authority: "text",
            lat: "double precision",
            lng: "double precision",
          },
        },
        onQuery(sql) {
          if (
            (sql.includes("FROM dc_facilities\n") ||
              sql.includes("FROM network_facilities\n") ||
              sql.includes("FROM generation_pipeline\n")) &&
            sql.includes("lat")
          ) {
            throw pgError('column "lat" does not exist', "42703");
          }
          if (sql.includes("FROM dc_facilities_map")) {
            return [
              {
                id: 72,
                name: "Ashburn One",
                operator: "Equinix",
                city: "Ashburn",
                state: "VA",
                country: "US",
                status: "operational",
                capacity_mw: "50",
                facility_type: "colo",
                source: "im3",
                source_url: null,
                lat: "39.0438",
                lng: "-77.4874",
              },
            ];
          }
          if (sql.includes("FROM network_facilities_map")) {
            return [
              {
                pdb_id: 12,
                name: "Equinix DC11",
                org_name: "Equinix",
                city: "Ashburn",
                state: "VA",
                country: "US",
                net_count: 100,
                ix_count: 4,
                carrier_count: 25,
                status: "ok",
                lat: 39.01,
                lng: -77.46,
              },
            ];
          }
          if (sql.includes("FROM generation_pipeline_map")) {
            return [
              {
                plant_id: "P1",
                plant_name: "Solar Ridge",
                utility_name: "Dominion",
                state: "VA",
                county: "Loudoun",
                technology: "Solar",
                capacity_mw: "300.5",
                planned_year: 2027,
                status_code: "V",
                balancing_authority: "PJM",
                lat: 38.9,
                lng: -77.5,
              },
            ];
          }
          return [];
        },
      });
      state.db = db;

      const facs = await queryDcFacilitiesMap(100);
      expect(facs).toHaveLength(1);
      expect(facs?.[0]).toMatchObject({ id: "72", capacity_mw: 50, lat: 39.0438, lng: -77.4874 });

      const nets = await queryNetworkFacilitiesMap();
      expect(nets).toHaveLength(1);
      expect(nets?.[0]).toMatchObject({ pdb_id: 12, carrier_count: 25, lat: 39.01, lng: -77.46 });

      const gens = await queryGenerationPipelineMap(2026, 50);
      expect(gens).toHaveLength(1);
      expect(gens?.[0]).toMatchObject({ plant_id: "P1", capacity_mw: 300.5, balancing_authority: "PJM" });

      expect(calls.some((c) => c.sql.includes("FROM dc_facilities_map"))).toBe(true);
      expect(calls.some((c) => c.sql.includes("FROM network_facilities_map"))).toBe(true);
      expect(calls.some((c) => c.sql.includes("FROM generation_pipeline_map"))).toBe(true);
    });

    it("falls back to PostGIS ST_Y/ST_X on base location column when *_map view is absent", async () => {
      const { db, calls } = makeFakePgDb({
        relations: {
          dc_facilities: { id: "bigint", name: "text", location: "user-defined" },
        },
        onQuery(sql) {
          if (sql.includes("WHERE lat IS NOT NULL")) {
            throw pgError('column "lat" does not exist', "42703");
          }
          return [{ id: 1, name: "Geo Facility", lat: 47.6, lng: -122.3 }];
        },
      });
      state.db = db;

      const facs = await queryDcFacilitiesMap(10);
      expect(facs).toHaveLength(1);
      expect(calls.at(-1)?.sql).toContain("ST_Y(location::geometry) AS lat");
      expect(calls.at(-1)?.sql).toContain("ST_X(location::geometry) AS lng");
    });

    it("rethrows instead of silently returning null when schema is unrecognized", async () => {
      state.db = makeFakePgDb({
        relations: { dc_facilities: { id: "bigint", name: "text" } },
        onQuery() {
          throw pgError('column "lat" does not exist', "42703");
        },
      }).db;

      await expect(queryDcFacilitiesMap(10)).rejects.toThrow(/lat/);
    });
  });

  describe("sponsorship_placements (slot_type / target_url / boolean is_active)", () => {
    it("adapts active placement and analytics queries to legacy column names", async () => {
      const { db, calls } = makeFakePgDb({
        relations: {
          sponsorship_placements: {
            id: "uuid",
            sponsor_name: "text",
            tagline: "text",
            target_url: "text",
            slot_type: "text",
            is_active: "boolean",
            start_date: "date",
            end_date: "date",
            impressions: "integer",
            clicks: "integer",
          },
        },
        onQuery(sql) {
          if (sql.includes("cta_url")) {
            throw pgError('column "cta_url" does not exist', "42703");
          }
          if (sql.includes("placement_type")) {
            throw pgError('column "placement_type" does not exist', "42703");
          }
          return [
            {
              id: "sp-1",
              sponsor_name: "Vertiv",
              tagline: "Critical digital infrastructure",
              target_url: "https://www.vertiv.com",
              slot_type: "banner",
              is_active: true,
              start_date: "2024-01-01",
              end_date: "2026-12-31",
              impressions: 100,
              clicks: 5,
            },
          ];
        },
      });
      state.db = db;

      const active = await queryActiveSponsorshipPlacement("banner");
      expect(active).toEqual({
        id: "sp-1",
        sponsor_name: "Vertiv",
        logo_url: null,
        tagline: "Critical digital infrastructure",
        cta_url: "https://www.vertiv.com",
        cta_text: null,
        placement_type: "banner",
      });
      expect(calls.some((c) => c.sql.includes("is_active IS TRUE"))).toBe(true);

      const analytics = await querySponsorshipPlacements({ sponsorName: "vertiv" });
      expect(analytics).toHaveLength(1);
      expect(analytics?.[0]).toMatchObject({
        id: "sp-1",
        sponsor_name: "Vertiv",
        placement_type: "banner",
        impressions: 100,
        clicks: 5,
        is_active: true,
      });
    });

    it("fails closed on connection failure instead of swallowing to null", async () => {
      state.db = makeFakePgDb({
        onQuery() {
          throw new Error("connection terminated");
        },
      }).db;

      await expect(queryActiveSponsorshipPlacement("banner")).rejects.toThrow(
        /connection terminated/,
      );
      await expect(querySponsorshipPlacements()).rejects.toThrow(/connection terminated/);
    });
  });

  describe("numeric string coercion (tbcp_awards & generation_pipeline)", () => {
    it("coerces string lat/lng/award_amount_usd from Postgres NUMERIC columns", async () => {
      state.db = makeFakePgDb({
        onQuery() {
          return {
            id: "a1",
            slug: "hawaii-dhhl",
            grantee_name: "DHHL",
            tribe_name: null,
            state: "HI",
            award_amount_usd: "17000000.50",
            nofo_round: "1",
            project_type: "I",
            lat: "21.3069",
            lng: "-157.8583",
            raw_properties: { BIA_REGION: "Pacific" },
          };
        },
      }).db;

      const row = await queryTbcpAwardBySlug("hawaii-dhhl");
      expect(row?.lat).toBe(21.3069);
      expect(row?.lng).toBe(-157.8583);
      expect(row?.award_amount_usd).toBe(17000000.5);
      expect(row?.lat?.toFixed(4)).toBe("21.3069");
    });

    it("coerces generation_pipeline capacity_mw numeric strings for state market sums", async () => {
      state.db = makeFakePgDb({
        onQuery() {
          return [
            {
              plant_id: "p1",
              plant_name: "Plant A",
              utility_name: "Util",
              county: "Loudoun",
              technology: "Solar",
              capacity_mw: "450.5",
              planned_year: "2027",
            },
          ];
        },
      }).db;

      const rows = await queryGenerationPipelineByState("VA", 2026, 20);
      expect(rows[0].capacity_mw).toBe(450.5);
      expect(typeof rows[0].capacity_mw).toBe("number");
      expect(rows[0].planned_year).toBe(2027);
    });
  });
});
