import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import {
  isMissingColumnError,
  isSchemaMismatchError,
  readRelationColumns,
  toBooleanFlag,
  toIsoStringOrNull,
  toNullableNumber,
} from "@/lib/db/legacy-schema";

export interface SponsorshipPlacementRow {
  id: string;
  sponsor_name: string;
  logo_url: string | null;
  tagline: string | null;
  cta_url: string | null;
  cta_text: string | null;
  placement_type: string;
  is_active?: number | boolean;
  start_date?: string | null;
  end_date?: string | null;
  impressions?: number | null;
  clicks?: number | null;
}

export interface SponsorshipAnalyticsFilters {
  sponsorName?: string;
  fromDate?: string;
  toDate?: string;
}

const TYPE_COLUMNS = ["placement_type", "slot_type"] as const;
const URL_COLUMNS = ["cta_url", "target_url"] as const;
const ACTIVE_OPTIONAL_COLUMNS = ["logo_url", "tagline", "cta_text"] as const;
const ANALYTICS_OPTIONAL_COLUMNS = [
  "start_date",
  "end_date",
  "impressions",
  "clicks",
  "is_active",
] as const;

export async function queryActiveSponsorshipPlacement(
  placementType: string,
): Promise<SponsorshipPlacementRow | null> {
  const db = await getD1();
  try {
    const now = new Date().toISOString();
    let row: Record<string, unknown> | null;
    let typeCol: (typeof TYPE_COLUMNS)[number] = "placement_type";
    let urlCol: (typeof URL_COLUMNS)[number] | null = "cta_url";

    try {
      row = await db
        .prepare(
          `SELECT id, sponsor_name, logo_url, tagline, cta_url, cta_text, placement_type
           FROM sponsorship_placements
           WHERE is_active = 1
             AND placement_type = ?
             AND (start_date IS NULL OR start_date <= ?)
             AND (end_date IS NULL OR end_date >= ?)
           LIMIT 1`,
        )
        .bind(placementType, now, now)
        .first<Record<string, unknown>>();
    } catch (error) {
      if (!isSchemaMismatchError(error)) throw error;
      const columns = await readRelationColumns(db, "sponsorship_placements");
      const resolvedType = TYPE_COLUMNS.find((c) => columns.has(c));
      if (!columns.has("id") || !columns.has("sponsor_name") || !resolvedType) {
        throw error;
      }
      typeCol = resolvedType;
      urlCol = URL_COLUMNS.find((c) => columns.has(c)) ?? null;
      const selectCols: string[] = ["id", "sponsor_name", typeCol];
      if (urlCol) selectCols.push(urlCol);
      for (const col of ACTIVE_OPTIONAL_COLUMNS) {
        if (columns.has(col)) selectCols.push(col);
      }

      const conditions: string[] = [`${typeCol} = ?`];
      const binds: string[] = [placementType];
      if (columns.has("is_active")) {
        conditions.push(
          columns.get("is_active") === "boolean" ? "is_active IS TRUE" : "is_active = 1",
        );
      }
      if (columns.has("start_date")) {
        conditions.push("(start_date IS NULL OR start_date <= ?)");
        binds.push(now);
      }
      if (columns.has("end_date")) {
        conditions.push("(end_date IS NULL OR end_date >= ?)");
        binds.push(now);
      }

      console.warn("Konative sponsorship_placements uses legacy schema", {
        typeCol,
        urlCol,
        isActiveType: columns.get("is_active") ?? null,
      });

      row = await db
        .prepare(
          `SELECT ${selectCols.join(", ")}
           FROM sponsorship_placements
           WHERE ${conditions.join(" AND ")}
           LIMIT 1`,
        )
        .bind(...binds)
        .first<Record<string, unknown>>();
    }

    if (!row) return null;
    return {
      id: String(row.id),
      sponsor_name: String(row.sponsor_name),
      logo_url: row.logo_url == null ? null : String(row.logo_url),
      tagline: row.tagline == null ? null : String(row.tagline),
      cta_url: urlCol && row[urlCol] != null ? String(row[urlCol]) : null,
      cta_text: row.cta_text == null ? null : String(row.cta_text),
      placement_type: String(row[typeCol]),
    };
  } catch (error) {
    return rethrowD1OperationFailure("queryActiveSponsorshipPlacement", error);
  }
}

/**
 * Atomically bump a sponsorship counter. A single UPDATE with COALESCE is race-free
 * on both D1 and Postgres and also handles NULL counters (a bound `0` never equals
 * NULL in a compare-and-swap). Returns false when the placement does not exist.
 * Database failures are logged and rethrown so the caller cannot mistake an
 * outage for "unknown placement".
 */
export async function incrementSponsorshipCounter(
  entityId: string,
  field: "impressions" | "clicks",
): Promise<boolean> {
  if (field !== "impressions" && field !== "clicks") {
    throw new Error(`Unsupported sponsorship counter: ${String(field)}`);
  }
  const db = await getD1();
  try {
    const result = await db
      .prepare(
        `UPDATE sponsorship_placements SET ${field} = COALESCE(${field}, 0) + 1
         WHERE id = ?`,
      )
      .bind(entityId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  } catch (error) {
    return rethrowD1OperationFailure("incrementSponsorshipCounter", error);
  }
}

export async function querySponsorshipPlacements(
  filters: SponsorshipAnalyticsFilters = {},
): Promise<SponsorshipPlacementRow[] | null> {
  const db = await getD1();
  try {
    const conditions: string[] = [];
    const binds: string[] = [];

    if (filters.sponsorName) {
      conditions.push("LOWER(sponsor_name) LIKE ?");
      binds.push(`%${filters.sponsorName.toLowerCase()}%`);
    }
    if (filters.fromDate) {
      conditions.push("start_date >= ?");
      binds.push(filters.fromDate);
    }
    if (filters.toDate) {
      conditions.push("end_date <= ?");
      binds.push(filters.toDate);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    let results: Array<Record<string, unknown>>;
    let typeCol: (typeof TYPE_COLUMNS)[number] = "placement_type";

    try {
      ({ results } = await db
        .prepare(
          `SELECT id, sponsor_name, placement_type, start_date, end_date, impressions, clicks, is_active
           FROM sponsorship_placements
           ${where}
           ORDER BY start_date DESC`,
        )
        .bind(...binds)
        .all<Record<string, unknown>>());
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      const columns = await readRelationColumns(db, "sponsorship_placements");
      const resolvedType = TYPE_COLUMNS.find((c) => columns.has(c));
      if (!columns.has("id") || !columns.has("sponsor_name") || !resolvedType) {
        throw error;
      }
      typeCol = resolvedType;
      const selectCols: string[] = ["id", "sponsor_name", typeCol];
      for (const col of ANALYTICS_OPTIONAL_COLUMNS) {
        if (columns.has(col)) selectCols.push(col);
      }

      const legacyConds: string[] = [];
      const legacyBinds: string[] = [];
      if (filters.sponsorName) {
        legacyConds.push("LOWER(sponsor_name) LIKE ?");
        legacyBinds.push(`%${filters.sponsorName.toLowerCase()}%`);
      }
      if (filters.fromDate && columns.has("start_date")) {
        legacyConds.push("start_date >= ?");
        legacyBinds.push(filters.fromDate);
      }
      if (filters.toDate && columns.has("end_date")) {
        legacyConds.push("end_date <= ?");
        legacyBinds.push(filters.toDate);
      }
      const legacyWhere = legacyConds.length ? `WHERE ${legacyConds.join(" AND ")}` : "";
      const orderClause = columns.has("start_date") ? "ORDER BY start_date DESC" : "ORDER BY id";

      console.warn("Konative sponsorship_placements analytics query uses legacy column names", {
        typeCol,
      });

      ({ results } = await db
        .prepare(
          `SELECT ${selectCols.join(", ")}
           FROM sponsorship_placements
           ${legacyWhere}
           ${orderClause}`,
        )
        .bind(...legacyBinds)
        .all<Record<string, unknown>>());
    }

    return (results ?? []).map((row) => ({
      id: String(row.id),
      sponsor_name: String(row.sponsor_name),
      logo_url: null,
      tagline: null,
      cta_url: null,
      cta_text: null,
      placement_type: String(row[typeCol]),
      start_date: toIsoStringOrNull(row.start_date),
      end_date: toIsoStringOrNull(row.end_date),
      impressions: toNullableNumber(row.impressions),
      clicks: toNullableNumber(row.clicks),
      is_active: toBooleanFlag(row.is_active),
    }));
  } catch (error) {
    return rethrowD1OperationFailure("querySponsorshipPlacements", error);
  }
}
