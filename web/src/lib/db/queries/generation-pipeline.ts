import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { parseJsonObject } from "@/lib/db/json";
import {
  isMissingColumnError,
  readRelationColumns,
  toNullableNumber,
} from "@/lib/db/legacy-schema";

export interface GenerationPipelineMapRow {
  plant_id: string | null;
  plant_name: string | null;
  utility_name: string | null;
  state: string | null;
  county: string | null;
  technology: string | null;
  capacity_mw: number | null;
  planned_year: number | null;
  status_code: string | null;
  balancing_authority: string | null;
  lng: number;
  lat: number;
}

const MAP_VIEW_COLUMNS = [
  "plant_id",
  "plant_name",
  "utility_name",
  "state",
  "county",
  "technology",
  "capacity_mw",
  "planned_year",
  "status_code",
  "balancing_authority",
  "lat",
  "lng",
] as const;

const BASE_TABLE_COLUMNS = [
  "plant_id",
  "plant_name",
  "utility_name",
  "state",
  "county",
  "technology",
  "capacity_mw",
  "planned_year",
  "status_code",
  "balancing_authority",
  "raw_data",
] as const;

function mapGenerationRow(row: Record<string, unknown>): GenerationPipelineMapRow | null {
  const lat = toNullableNumber(row.lat);
  const lng = toNullableNumber(row.lng);
  const capacityMw = toNullableNumber(row.capacity_mw);
  if (lat == null || lng == null || capacityMw == null) return null;
  const raw = parseJsonObject(
    row.raw_data as string | Record<string, unknown> | null | undefined,
  );
  return {
    plant_id: row.plant_id == null ? null : String(row.plant_id),
    plant_name: row.plant_name == null ? null : String(row.plant_name),
    utility_name: row.utility_name == null ? null : String(row.utility_name),
    state: row.state == null ? null : String(row.state),
    county: row.county == null ? null : String(row.county),
    technology: row.technology == null ? null : String(row.technology),
    capacity_mw: capacityMw,
    planned_year: toNullableNumber(row.planned_year),
    status_code:
      row.status_code != null
        ? String(row.status_code)
        : typeof raw.status_code === "string"
          ? raw.status_code
          : null,
    balancing_authority:
      row.balancing_authority != null
        ? String(row.balancing_authority)
        : typeof raw.balancing_authority === "string"
          ? raw.balancing_authority
          : null,
    lng,
    lat,
  };
}

export async function queryGenerationPipelineMap(
  minYear = new Date().getFullYear(),
  limit = 500,
): Promise<GenerationPipelineMapRow[] | null> {
  const db = await getD1();
  try {
    let results: Array<Record<string, unknown>>;
    try {
      ({ results } = await db
        .prepare(
          `SELECT plant_id, plant_name, utility_name, state, county, technology,
                  capacity_mw, planned_year, lat, lng, raw_data
           FROM generation_pipeline
           WHERE capacity_mw IS NOT NULL
             AND planned_year >= ?
             AND lat IS NOT NULL AND lng IS NOT NULL
           ORDER BY capacity_mw DESC
           LIMIT ?`,
        )
        .bind(minYear, limit)
        .all<Record<string, unknown>>());
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      const viewCols = await readRelationColumns(db, "generation_pipeline_map");
      if (
        viewCols.has("lat") &&
        viewCols.has("lng") &&
        viewCols.has("capacity_mw") &&
        viewCols.has("planned_year")
      ) {
        const selectCols = MAP_VIEW_COLUMNS.filter((c) => viewCols.has(c));
        console.warn("Konative generation_pipeline map query using legacy view generation_pipeline_map");
        ({ results } = await db
          .prepare(
            `SELECT ${selectCols.join(", ")}
             FROM generation_pipeline_map
             WHERE capacity_mw IS NOT NULL
               AND planned_year >= ?
               AND lat IS NOT NULL AND lng IS NOT NULL
             ORDER BY capacity_mw DESC
             LIMIT ?`,
          )
          .bind(minYear, limit)
          .all<Record<string, unknown>>());
      } else {
        const baseCols = await readRelationColumns(db, "generation_pipeline");
        if (
          !baseCols.has("location") ||
          !baseCols.has("capacity_mw") ||
          !baseCols.has("planned_year")
        ) {
          throw error;
        }
        const selectCols = BASE_TABLE_COLUMNS.filter((c) => baseCols.has(c));
        console.warn("Konative generation_pipeline map query using PostGIS location projection");
        ({ results } = await db
          .prepare(
            `SELECT ${selectCols.join(", ")},
                    ST_Y(location::geometry) AS lat,
                    ST_X(location::geometry) AS lng
             FROM generation_pipeline
             WHERE capacity_mw IS NOT NULL
               AND planned_year >= ?
               AND location IS NOT NULL
             ORDER BY capacity_mw DESC
             LIMIT ?`,
          )
          .bind(minYear, limit)
          .all<Record<string, unknown>>());
      }
    }

    return (results ?? [])
      .map(mapGenerationRow)
      .filter((r): r is GenerationPipelineMapRow => r !== null);
  } catch (error) {
    return rethrowD1OperationFailure("queryGenerationPipelineMap", error);
  }
}

export async function countGenerationPipeline(): Promise<number> {
  const db = await getD1();
  try {
    const row = await db
      .prepare(`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM generation_pipeline`)
      .first<{ count: number | string }>();
    return toCount(row?.count);
  } catch (error) {
    return rethrowD1OperationFailure("countGenerationPipeline", error);
  }
}
