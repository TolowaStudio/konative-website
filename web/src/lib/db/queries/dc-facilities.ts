import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { parseJsonObject } from "@/lib/db/json";
import {
  isMissingColumnError,
  readRelationColumns,
  toNullableNumber,
} from "@/lib/db/legacy-schema";

export interface DcFacilityMapRow {
  id: string;
  name: string;
  operator: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  status: string | null;
  capacity_mw: number | null;
  facility_type: string | null;
  source: string | null;
  source_url: string | null;
  lng: number;
  lat: number;
}

const MAP_VIEW_COLUMNS = [
  "id",
  "name",
  "operator",
  "city",
  "state",
  "country",
  "status",
  "capacity_mw",
  "facility_type",
  "source",
  "source_url",
  "lat",
  "lng",
] as const;

const BASE_TABLE_COLUMNS = [
  "id",
  "name",
  "operator",
  "city",
  "state",
  "country",
  "status",
  "capacity_mw",
  "facility_type",
  "source",
  "source_url",
  "raw_data",
] as const;

function mapFacilityRow(row: Record<string, unknown>): DcFacilityMapRow | null {
  const lat = toNullableNumber(row.lat);
  const lng = toNullableNumber(row.lng);
  if (lat == null || lng == null) return null;
  const raw = parseJsonObject(
    row.raw_data as string | Record<string, unknown> | null | undefined,
  );
  return {
    id: String(row.id),
    name: String(row.name),
    operator: row.operator == null ? null : String(row.operator),
    city: row.city == null ? null : String(row.city),
    state: row.state == null ? null : String(row.state),
    country:
      row.country != null
        ? String(row.country)
        : typeof raw.country === "string"
          ? raw.country
          : "US",
    status: row.status == null ? null : String(row.status),
    capacity_mw: toNullableNumber(row.capacity_mw),
    facility_type: row.facility_type == null ? null : String(row.facility_type),
    source:
      row.source != null
        ? String(row.source)
        : typeof raw.source === "string"
          ? raw.source
          : "im3",
    source_url:
      row.source_url != null
        ? String(row.source_url)
        : typeof raw.source_url === "string"
          ? raw.source_url
          : null,
    lng,
    lat,
  };
}

export async function queryDcFacilitiesMap(
  limit = 2000,
): Promise<DcFacilityMapRow[] | null> {
  const db = await getD1();
  try {
    let results: Array<Record<string, unknown>>;
    try {
      ({ results } = await db
        .prepare(
          `SELECT id, name, operator, city, state, status, capacity_mw, facility_type, lat, lng, raw_data
           FROM dc_facilities
           WHERE lat IS NOT NULL AND lng IS NOT NULL
           LIMIT ?`,
        )
        .bind(limit)
        .all<Record<string, unknown>>());
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      const viewCols = await readRelationColumns(db, "dc_facilities_map");
      if (viewCols.has("id") && viewCols.has("name") && viewCols.has("lat") && viewCols.has("lng")) {
        const selectCols = MAP_VIEW_COLUMNS.filter((c) => viewCols.has(c));
        console.warn("Konative dc_facilities map query using legacy view dc_facilities_map");
        ({ results } = await db
          .prepare(
            `SELECT ${selectCols.join(", ")}
             FROM dc_facilities_map
             WHERE lat IS NOT NULL AND lng IS NOT NULL
             LIMIT ?`,
          )
          .bind(limit)
          .all<Record<string, unknown>>());
      } else {
        const baseCols = await readRelationColumns(db, "dc_facilities");
        if (!baseCols.has("id") || !baseCols.has("name") || !baseCols.has("location")) {
          throw error;
        }
        const selectCols = BASE_TABLE_COLUMNS.filter((c) => baseCols.has(c));
        console.warn("Konative dc_facilities map query using PostGIS location projection");
        ({ results } = await db
          .prepare(
            `SELECT ${selectCols.join(", ")},
                    ST_Y(location::geometry) AS lat,
                    ST_X(location::geometry) AS lng
             FROM dc_facilities
             WHERE location IS NOT NULL
             LIMIT ?`,
          )
          .bind(limit)
          .all<Record<string, unknown>>());
      }
    }

    return (results ?? [])
      .map(mapFacilityRow)
      .filter((r): r is DcFacilityMapRow => r !== null);
  } catch (error) {
    return rethrowD1OperationFailure("queryDcFacilitiesMap", error);
  }
}

export async function countDcFacilities(): Promise<number> {
  const db = await getD1();
  try {
    const row = await db
      .prepare(`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM dc_facilities`)
      .first<{ count: number | string }>();
    return toCount(row?.count);
  } catch (error) {
    return rethrowD1OperationFailure("countDcFacilities", error);
  }
}
