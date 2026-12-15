import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";

export interface DcProjectListRow {
  id: string;
  name: string;
  state: string | null;
  status: string | null;
  availability_score: number;
  power_score: number;
  water_score: number;
  fiber_score: number;
}

export interface DcFacilityDetailRow {
  id: string;
  name: string;
  operator: string | null;
  city: string | null;
  state: string | null;
  county: string | null;
  country: string | null;
  sqft: number | null;
  capacity_mw: number | null;
  status: string | null;
  facility_type: string | null;
  source_url: string | null;
  source: string | null;
  ingested_at: string | null;
}

export interface DcAvailabilityScoreRow {
  availability_score: number;
  power_score: number;
  water_score: number;
  fiber_score: number;
  land_score: number;
  permitting_score: number;
  momentum_score: number;
  lat: number;
  lng: number;
}

function parseRawData(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function queryDcProjectsList(limit = 500): Promise<DcProjectListRow[]> {
  const db = await getD1();
  try {
    const { results } = await db
      .prepare(
        `SELECT f.id, f.name, f.state, f.status,
                s.availability_score, s.power_score, s.water_score, s.fiber_score
         FROM dc_facilities f
         INNER JOIN dc_availability_scores s ON f.id = s.id
         ORDER BY s.availability_score DESC
         LIMIT ?`,
      )
      .bind(limit)
      .all<DcProjectListRow>();
    return results ?? [];
  } catch (error) {
    return rethrowD1OperationFailure("queryDcProjectsList", error);
  }
}

export async function queryDcFacilityWithScores(
  id: string,
): Promise<{ facility: DcFacilityDetailRow; scores: DcAvailabilityScoreRow } | null> {
  const db = await getD1();
  try {
    const facilityRow = await db
      .prepare(
        `SELECT id, name, operator, city, state, status, capacity_mw, facility_type, raw_data, created_at
         FROM dc_facilities WHERE id = ?`,
      )
      .bind(id)
      .first<{
        id: string;
        name: string;
        operator: string | null;
        city: string | null;
        state: string | null;
        status: string | null;
        capacity_mw: number | null;
        facility_type: string | null;
        raw_data: string | null;
        created_at: string | null;
      }>();

    if (!facilityRow) return null;

    const raw = parseRawData(facilityRow.raw_data);
    const facility: DcFacilityDetailRow = {
      id: facilityRow.id,
      name: facilityRow.name,
      operator: facilityRow.operator,
      city: facilityRow.city,
      state: facilityRow.state,
      county: (raw.county as string) ?? null,
      country: (raw.country as string) ?? null,
      sqft: typeof raw.sqft === "number" ? raw.sqft : null,
      capacity_mw: facilityRow.capacity_mw,
      status: facilityRow.status,
      facility_type: facilityRow.facility_type,
      source_url: (raw.source_url as string) ?? null,
      source: (raw.source as string) ?? null,
      ingested_at: facilityRow.created_at,
    };

    const scoreRow = await db
      .prepare(
        `SELECT availability_score, power_score, water_score, fiber_score,
                land_score, permitting_score, momentum_score, lat, lng
         FROM dc_availability_scores WHERE id = ?`,
      )
      .bind(id)
      .first<DcAvailabilityScoreRow>();

    const scores: DcAvailabilityScoreRow = scoreRow ?? {
      availability_score: 0,
      power_score: 0,
      water_score: 0,
      fiber_score: 0,
      land_score: 10,
      permitting_score: 8,
      momentum_score: 8,
      lat: 0,
      lng: 0,
    };

    return { facility, scores };
  } catch (error) {
    return rethrowD1OperationFailure("queryDcFacilityWithScores", error);
  }
}

export async function queryDcFacilitiesByState(
  stateAbbr: string,
  limit = 50,
): Promise<
  Array<{
    id: string;
    name: string;
    operator: string | null;
    city: string | null;
    state: string | null;
    status: string | null;
    capacity_mw: number | null;
    facility_type: string | null;
  }>
> {
  const db = await getD1();
  const pattern = `%${stateAbbr}%`;
  try {
    const { results } = await db
      .prepare(
        `SELECT id, name, operator, city, state, status, capacity_mw, facility_type
         FROM dc_facilities
         WHERE state LIKE ? OR state = ?
         LIMIT ?`,
      )
      .bind(pattern, stateAbbr, limit)
      .all<{
        id: string;
        name: string;
        operator: string | null;
        city: string | null;
        state: string | null;
        status: string | null;
        capacity_mw: number | null;
        facility_type: string | null;
      }>();
    return results ?? [];
  } catch (error) {
    return rethrowD1OperationFailure("queryDcFacilitiesByState", error);
  }
}