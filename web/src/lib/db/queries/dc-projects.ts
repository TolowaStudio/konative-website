import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { parseJsonObject } from "@/lib/db/json";
import { stateMatchValues } from "@/lib/db/queries/state-match";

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
): Promise<{ facility: DcFacilityDetailRow; scores: DcAvailabilityScoreRow | null } | null> {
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

    const raw = parseJsonObject(facilityRow.raw_data);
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

    // No score row means the facility has not been scored yet. Return null and let
    // the page say so; never invent scores or (0, 0) coordinates for it.
    const scores: DcAvailabilityScoreRow | null = scoreRow ?? null;

    return { facility, scores };
  } catch (error) {
    return rethrowD1OperationFailure("queryDcFacilityWithScores", error);
  }
}

/**
 * Facilities in a state. `state` is matched exactly (case-insensitive, trimmed)
 * against the abbreviation or, when given, the full name. A substring match is
 * wrong: `%VA%` matches "Nevada" and misses "Virginia".
 */
export async function queryDcFacilitiesByState(
  stateAbbr: string,
  limit = 50,
  stateName?: string,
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
  const values = stateMatchValues(stateAbbr, stateName);
  try {
    const { results } = await db
      .prepare(
        `SELECT id, name, operator, city, state, status, capacity_mw, facility_type
         FROM dc_facilities
         WHERE UPPER(TRIM(state)) IN (${values.map(() => "?").join(", ")})
         ORDER BY name, id
         LIMIT ?`,
      )
      .bind(...values, limit)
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
