import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { parseJsonObject } from "@/lib/db/json";
import {
  isInvalidTextRepresentationError,
  isMissingColumnError,
  readRelationColumns,
  toIsoStringOrNull,
  toNullableNumber,
} from "@/lib/db/legacy-schema";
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
  /** null when the stored coordinate is missing or not a finite number. */
  lat: number | null;
  lng: number | null;
}

const FACILITY_DETAIL_COLUMNS = [
  "id",
  "name",
  "operator",
  "city",
  "state",
  "county",
  "country",
  "sqft",
  "capacity_mw",
  "status",
  "facility_type",
  "source_url",
  "source",
  "ingested_at",
  "created_at",
  "raw_data",
] as const;

function toScoreNumber(value: unknown): number {
  return toNullableNumber(value) ?? 0;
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
      .all<Record<string, unknown>>();
    return (results ?? []).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      state: row.state == null ? null : String(row.state),
      status: row.status == null ? null : String(row.status),
      availability_score: toScoreNumber(row.availability_score),
      power_score: toScoreNumber(row.power_score),
      water_score: toScoreNumber(row.water_score),
      fiber_score: toScoreNumber(row.fiber_score),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryDcProjectsList", error);
  }
}

export async function queryDcFacilityWithScores(
  id: string,
): Promise<{ facility: DcFacilityDetailRow; scores: DcAvailabilityScoreRow | null } | null> {
  const db = await getD1();
  try {
    let facilityRow: Record<string, unknown> | null;
    try {
      facilityRow = await db
        .prepare(
          `SELECT id, name, operator, city, state, status, capacity_mw, facility_type, raw_data, created_at
           FROM dc_facilities WHERE id = ?`,
        )
        .bind(id)
        .first<Record<string, unknown>>();
    } catch (error) {
      if (isInvalidTextRepresentationError(error)) {
        return null;
      }
      if (!isMissingColumnError(error)) throw error;
      const columns = await readRelationColumns(db, "dc_facilities");
      if (!columns.has("id") || !columns.has("name")) {
        throw error;
      }
      const selectCols = FACILITY_DETAIL_COLUMNS.filter((c) => columns.has(c));
      console.warn("Konative dc_facilities uses legacy column names", {
        columns: selectCols,
      });
      try {
        facilityRow = await db
          .prepare(`SELECT ${selectCols.join(", ")} FROM dc_facilities WHERE id = ?`)
          .bind(id)
          .first<Record<string, unknown>>();
      } catch (legacyError) {
        if (isInvalidTextRepresentationError(legacyError)) {
          return null;
        }
        throw legacyError;
      }
    }

    if (!facilityRow) return null;

    const raw = parseJsonObject(
      facilityRow.raw_data as string | Record<string, unknown> | null | undefined,
    );
    const facility: DcFacilityDetailRow = {
      id: String(facilityRow.id),
      name: String(facilityRow.name),
      operator: facilityRow.operator == null ? null : String(facilityRow.operator),
      city: facilityRow.city == null ? null : String(facilityRow.city),
      state: facilityRow.state == null ? null : String(facilityRow.state),
      county:
        facilityRow.county != null
          ? String(facilityRow.county)
          : typeof raw.county === "string"
            ? raw.county
            : null,
      country:
        facilityRow.country != null
          ? String(facilityRow.country)
          : typeof raw.country === "string"
            ? raw.country
            : null,
      sqft: toNullableNumber(facilityRow.sqft) ?? toNullableNumber(raw.sqft),
      capacity_mw: toNullableNumber(facilityRow.capacity_mw),
      status: facilityRow.status == null ? null : String(facilityRow.status),
      facility_type:
        facilityRow.facility_type == null ? null : String(facilityRow.facility_type),
      source_url:
        facilityRow.source_url != null
          ? String(facilityRow.source_url)
          : typeof raw.source_url === "string"
            ? raw.source_url
            : null,
      source:
        facilityRow.source != null
          ? String(facilityRow.source)
          : typeof raw.source === "string"
            ? raw.source
            : null,
      ingested_at: toIsoStringOrNull(facilityRow.ingested_at ?? facilityRow.created_at),
    };

    const scoreRow = await db
      .prepare(
        `SELECT availability_score, power_score, water_score, fiber_score,
                land_score, permitting_score, momentum_score, lat, lng
         FROM dc_availability_scores WHERE id = ?`,
      )
      .bind(id)
      .first<Record<string, unknown>>();

    // No score row means the facility has not been scored yet. Return null and let
    // the page say so; never invent scores or (0, 0) coordinates for it.
    const scores: DcAvailabilityScoreRow | null = scoreRow
      ? {
          availability_score: toScoreNumber(scoreRow.availability_score),
          power_score: toScoreNumber(scoreRow.power_score),
          water_score: toScoreNumber(scoreRow.water_score),
          fiber_score: toScoreNumber(scoreRow.fiber_score),
          land_score: toScoreNumber(scoreRow.land_score),
          permitting_score: toScoreNumber(scoreRow.permitting_score),
          momentum_score: toScoreNumber(scoreRow.momentum_score),
          lat: toNullableNumber(scoreRow.lat),
          lng: toNullableNumber(scoreRow.lng),
        }
      : null;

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
      .all<Record<string, unknown>>();
    return (results ?? []).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      operator: row.operator == null ? null : String(row.operator),
      city: row.city == null ? null : String(row.city),
      state: row.state == null ? null : String(row.state),
      status: row.status == null ? null : String(row.status),
      capacity_mw: toNullableNumber(row.capacity_mw),
      facility_type: row.facility_type == null ? null : String(row.facility_type),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryDcFacilitiesByState", error);
  }
}
