import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toNullableNumber } from "@/lib/db/legacy-schema";
import { stateMatchValues } from "@/lib/db/queries/state-match";

export async function queryNetworkFacilitiesByState(
  stateAbbr: string,
  limit = 30,
  stateName?: string,
): Promise<
  Array<{
    pdb_id: number | null;
    name: string | null;
    org_name: string | null;
    city: string | null;
    state: string | null;
    net_count: number | null;
    ix_count: number | null;
  }>
> {
  const db = await getD1();
  const values = stateMatchValues(stateAbbr, stateName);
  try {
    const { results } = await db
      .prepare(
        `SELECT pdb_id, name, org_name, city, state, net_count, ix_count
         FROM network_facilities
         WHERE UPPER(TRIM(state)) IN (${values.map(() => "?").join(", ")})
         ORDER BY name, pdb_id
         LIMIT ?`,
      )
      .bind(...values, limit)
      .all<{
        pdb_id: number | null;
        name: string | null;
        org_name: string | null;
        city: string | null;
        state: string | null;
        net_count: number | null;
        ix_count: number | null;
      }>();
    return results ?? [];
  } catch (error) {
    return rethrowD1OperationFailure("queryNetworkFacilitiesByState", error);
  }
}

export async function queryGenerationPipelineByState(
  stateAbbr: string,
  minYear: number,
  limit = 20,
): Promise<
  Array<{
    plant_id: string | null;
    plant_name: string | null;
    utility_name: string | null;
    county: string | null;
    technology: string | null;
    capacity_mw: number | null;
    planned_year: number | null;
  }>
> {
  const db = await getD1();
  try {
    // Postgres sorts NULLs first under DESC (SQLite sorts them last): order NULL capacity last
    // explicitly so unknown-size projects never crowd the top-MW projects out of the LIMIT.
    const { results } = await db
      .prepare(
        `SELECT plant_id, plant_name, utility_name, county, technology, capacity_mw, planned_year
         FROM generation_pipeline
         WHERE state = ? AND planned_year >= ?
         ORDER BY capacity_mw IS NULL, capacity_mw DESC, plant_id
         LIMIT ?`,
      )
      .bind(stateAbbr, minYear, limit)
      .all<{
        plant_id: string | null;
        plant_name: string | null;
        utility_name: string | null;
        county: string | null;
        technology: string | null;
        capacity_mw: number | null;
        planned_year: number | null;
      }>();
    return (results ?? []).map((row) => ({
      ...row,
      capacity_mw: toNullableNumber(row.capacity_mw),
      planned_year: toNullableNumber(row.planned_year),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("queryGenerationPipelineByState", error);
  }
}