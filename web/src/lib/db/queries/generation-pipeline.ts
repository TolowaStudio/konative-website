import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { parseJsonObject } from "@/lib/db/json";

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

function mapGenerationRow(row: {
  plant_id: string | null;
  plant_name: string | null;
  utility_name: string | null;
  state: string | null;
  county: string | null;
  technology: string | null;
  capacity_mw: number | null;
  planned_year: number | null;
  lat: number | null;
  lng: number | null;
  raw_data: string | null;
}): GenerationPipelineMapRow | null {
  if (row.lat == null || row.lng == null || row.capacity_mw == null) return null;
  const raw = parseJsonObject(row.raw_data);
  return {
    plant_id: row.plant_id,
    plant_name: row.plant_name,
    utility_name: row.utility_name,
    state: row.state,
    county: row.county,
    technology: row.technology,
    capacity_mw: row.capacity_mw,
    planned_year: row.planned_year,
    status_code: (raw.status_code as string) ?? null,
    balancing_authority: (raw.balancing_authority as string) ?? null,
    lng: row.lng,
    lat: row.lat,
  };
}

export async function queryGenerationPipelineMap(
  minYear = new Date().getFullYear(),
  limit = 500,
): Promise<GenerationPipelineMapRow[] | null> {
  const db = await getD1();
  try {
    const { results } = await db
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
      .all<Parameters<typeof mapGenerationRow>[0]>();

    return (results ?? [])
      .map(mapGenerationRow)
      .filter((r): r is GenerationPipelineMapRow => r !== null);
  } catch {
    return null;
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
