import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";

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

export async function queryActiveSponsorshipPlacement(
  placementType: string,
): Promise<SponsorshipPlacementRow | null> {
  const db = await getD1();
  try {
    const now = new Date().toISOString();
    return await db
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
      .first<SponsorshipPlacementRow>();
  } catch {
    return null;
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
      conditions.push("sponsor_name LIKE ?");
      binds.push(`%${filters.sponsorName}%`);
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
    const { results } = await db
      .prepare(
        `SELECT id, sponsor_name, placement_type, start_date, end_date, impressions, clicks, is_active
         FROM sponsorship_placements
         ${where}
         ORDER BY start_date DESC`,
      )
      .bind(...binds)
      .all<SponsorshipPlacementRow>();
    return results ?? [];
  } catch {
    return null;
  }
}
