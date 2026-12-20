import { beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnavailableError } from "@/lib/db";
import { PostgresDatabaseUnavailableError } from "@/lib/db/postgres-errors";

const mocks = vi.hoisted(() => ({
  queryDcFacilitiesMap: vi.fn(),
  queryNetworkFacilitiesMap: vi.fn(),
  queryGenerationPipelineMap: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  queryDcFacilitiesMap: mocks.queryDcFacilitiesMap,
  queryNetworkFacilitiesMap: mocks.queryNetworkFacilitiesMap,
  queryGenerationPipelineMap: mocks.queryGenerationPipelineMap,
}));
vi.mock("@sanity/client", () => ({ createClient: () => ({ fetch: vi.fn().mockResolvedValue([]) }) }));

const d1Facility = {
  id: "f1", name: "D1 DC", operator: "op", city: "c", state: "WA", country: "US",
  status: "operational", capacity_mw: 10, facility_type: "colo", source: "im3", source_url: null,
  lng: -120, lat: 47,
};
const d1Network = {
  pdb_id: 1, name: "D1 Net", org_name: "o", city: "c", state: "WA", country: "US",
  net_count: 1, ix_count: 1, carrier_count: 1, status: "ok", lng: -120, lat: 47,
};
const d1Power = {
  plant_id: "p1", plant_name: "D1 Plant", utility_name: "u", state: "WA", county: "k",
  technology: "solar", capacity_mw: 5, planned_year: 2027, status_code: "P",
  balancing_authority: "BA", lng: -120, lat: 47,
};

describe("GET /api/v1/map-data", () => {
  beforeEach(() => {
    mocks.queryDcFacilitiesMap.mockReset().mockResolvedValue([d1Facility]);
    mocks.queryNetworkFacilitiesMap.mockReset().mockResolvedValue([d1Network]);
    mocks.queryGenerationPipelineMap.mockReset().mockResolvedValue([d1Power]);
  });

  it("serves intel layers from D1", async () => {
    const { GET } = await import("../route");
    const body = await (await GET()).json();
    expect(body.counts.facilities).toBe(1);
    expect(body.counts.network).toBe(1);
    expect(body.counts.power).toBe(1);
  });

  it("returns empty layers when D1 has no rows", async () => {
    mocks.queryDcFacilitiesMap.mockResolvedValue([]);
    mocks.queryNetworkFacilitiesMap.mockResolvedValue([]);
    mocks.queryGenerationPipelineMap.mockResolvedValue([]);
    const { GET } = await import("../route");
    const body = await (await GET()).json();
    expect(body.counts.facilities).toBe(0);
    expect(body.counts.network).toBe(0);
    expect(body.counts.power).toBe(0);
  });

  it("rethrows DatabaseUnavailableError instead of returning empty layers", async () => {
    mocks.queryDcFacilitiesMap.mockRejectedValue(new DatabaseUnavailableError("DATABASE_URI missing"));
    const { GET } = await import("../route");
    await expect(GET()).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it("rethrows PostgresDatabaseUnavailableError from any DB layer", async () => {
    mocks.queryGenerationPipelineMap.mockRejectedValue(new PostgresDatabaseUnavailableError("no connection"));
    const { GET } = await import("../route");
    await expect(GET()).rejects.toBeInstanceOf(PostgresDatabaseUnavailableError);
  });

  it("logs and degrades only the failing layer on a non-fatal query error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.queryNetworkFacilitiesMap.mockRejectedValue(new Error("syntax error near x"));
    const { GET } = await import("../route");
    const body = await (await GET()).json();
    expect(body.counts.network).toBe(0);
    expect(body.counts.facilities).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(
      "map-data layer query failed",
      expect.objectContaining({ layer: "network", error: "syntax error near x" }),
    );
    errorSpy.mockRestore();
  });
});