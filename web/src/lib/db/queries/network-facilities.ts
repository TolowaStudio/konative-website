import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { parseJsonObject } from "@/lib/db/json";
import {
  isMissingColumnError,
  readRelationColumns,
  toNullableNumber,
} from "@/lib/db/legacy-schema";
import type { IntelDatabase } from "@/lib/db/types";

export interface NetworkFacilityMapRow {
  pdb_id: number | null;
  name: string | null;
  org_name: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  net_count: number | null;
  ix_count: number | null;
  carrier_count: number | null;
  status: string | null;
  lng: number;
  lat: number;
}

const MAP_VIEW_COLUMNS = [
  "pdb_id",
  "name",
  "org_name",
  "city",
  "state",
  "country",
  "net_count",
  "ix_count",
  "carrier_count",
  "status",
  "lat",
  "lng",
] as const;

const BASE_TABLE_COLUMNS = [
  "pdb_id",
  "name",
  "org_name",
  "city",
  "state",
  "country",
  "net_count",
  "ix_count",
  "carrier_count",
  "status",
  "raw_data",
] as const;

function mapNetworkRow(row: Record<string, unknown>): NetworkFacilityMapRow | null {
  const lat = toNullableNumber(row.lat);
  const lng = toNullableNumber(row.lng);
  if (lat == null || lng == null) return null;
  const raw = parseJsonObject(
    row.raw_data as string | Record<string, unknown> | null | undefined,
  );
  return {
    pdb_id: toNullableNumber(row.pdb_id),
    name: row.name == null ? null : String(row.name),
    org_name: row.org_name == null ? null : String(row.org_name),
    city: row.city == null ? null : String(row.city),
    state: row.state == null ? null : String(row.state),
    country:
      row.country != null
        ? String(row.country)
        : typeof raw.country === "string"
          ? raw.country
          : null,
    net_count: toNullableNumber(row.net_count),
    ix_count: toNullableNumber(row.ix_count),
    carrier_count:
      toNullableNumber(row.carrier_count) ?? toNullableNumber(raw.carrier_count),
    status:
      row.status != null
        ? String(row.status)
        : typeof raw.status === "string"
          ? raw.status
          : "ok",
    lng,
    lat,
  };
}

async function fetchPaginated(
  db: IntelDatabase,
  sql: string,
): Promise<Array<Record<string, unknown>>> {
  const PAGE = 1000;
  const all: Array<Record<string, unknown>> = [];
  for (let offset = 0; ; offset += PAGE) {
    const { results } = await db
      .prepare(sql)
      .bind(PAGE, offset)
      .all<Record<string, unknown>>();
    const batch = results ?? [];
    all.push(...batch);
    if (batch.length < PAGE) break;
  }
  return all;
}

export async function queryNetworkFacilitiesMap(): Promise<
  NetworkFacilityMapRow[] | null
> {
  const db = await getD1();
  try {
    let all: Array<Record<string, unknown>>;
    try {
      all = await fetchPaginated(
        db,
        `SELECT pdb_id, name, org_name, city, state, net_count, ix_count, lat, lng, raw_data
         FROM network_facilities
         WHERE lat IS NOT NULL AND lng IS NOT NULL
         LIMIT ? OFFSET ?`,
      );
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      const viewCols = await readRelationColumns(db, "network_facilities_map");
      if (viewCols.has("lat") && viewCols.has("lng")) {
        const selectCols = MAP_VIEW_COLUMNS.filter((c) => viewCols.has(c));
        const orderClause = viewCols.has("pdb_id") ? "ORDER BY pdb_id" : "";
        console.warn("Konative network_facilities map query using legacy view network_facilities_map");
        all = await fetchPaginated(
          db,
          `SELECT ${selectCols.join(", ")}
           FROM network_facilities_map
           WHERE lat IS NOT NULL AND lng IS NOT NULL
           ${orderClause}
           LIMIT ? OFFSET ?`,
        );
      } else {
        const baseCols = await readRelationColumns(db, "network_facilities");
        if (!baseCols.has("location")) {
          throw error;
        }
        const selectCols = BASE_TABLE_COLUMNS.filter((c) => baseCols.has(c));
        const orderClause = baseCols.has("pdb_id") ? "ORDER BY pdb_id" : "";
        console.warn("Konative network_facilities map query using PostGIS location projection");
        all = await fetchPaginated(
          db,
          `SELECT ${selectCols.join(", ")},
                  ST_Y(location::geometry) AS lat,
                  ST_X(location::geometry) AS lng
           FROM network_facilities
           WHERE location IS NOT NULL
           ${orderClause}
           LIMIT ? OFFSET ?`,
        );
      }
    }

    return all
      .map(mapNetworkRow)
      .filter((r): r is NetworkFacilityMapRow => r !== null);
  } catch (error) {
    return rethrowD1OperationFailure("queryNetworkFacilitiesMap", error);
  }
}

export async function countNetworkFacilities(): Promise<number> {
  const db = await getD1();
  try {
    const row = await db
      .prepare(`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM network_facilities`)
      .first<{ count: number | string }>();
    return toCount(row?.count);
  } catch (error) {
    return rethrowD1OperationFailure("countNetworkFacilities", error);
  }
}
