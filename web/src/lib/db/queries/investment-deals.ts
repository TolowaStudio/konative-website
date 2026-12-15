import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";

export interface InvestmentDealRow {
  id: string;
  title: string;
  slug: string | null;
  status: string | null;
  deal_type: string | null;
  amount_usd: number | null;
  announced_at: string | null;
  location_state: string | null;
  description: string | null;
  source_url: string | null;
  raw_data: string | null;
}

export interface InvestmentDealFilters {
  category?: string;
  entityName?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

function parseRawData(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** API/dashboard shape with legacy field names. */
export function mapDealForApi(row: InvestmentDealRow) {
  const raw = parseRawData(row.raw_data);
  return {
    id: row.id,
    entity_name: row.title,
    title: row.title,
    deal_type: row.deal_type,
    deal_value_usd: row.amount_usd,
    amount_usd: row.amount_usd,
    status: row.status,
    category: (raw.category as string) ?? null,
    power_capacity_mw:
      typeof raw.power_capacity_mw === "number" ? raw.power_capacity_mw : null,
    announced_at: row.announced_at,
    location_state: row.location_state,
    description: row.description,
    source_url: row.source_url,
  };
}

export async function queryInvestmentDeals(
  filters: InvestmentDealFilters = {},
): Promise<{ deals: InvestmentDealRow[]; total: number }> {
  const db = await getD1();
  const limit = Math.min(filters.limit ?? 50, 200);
  const offset = filters.offset ?? 0;

  const conditions: string[] = [];
  const binds: Array<string | number> = [];

  if (filters.status) {
    conditions.push("status = ?");
    binds.push(filters.status);
  }
  if (filters.entityName) {
    conditions.push("title LIKE ?");
    binds.push(`%${filters.entityName}%`);
  }
  if (filters.category) {
    conditions.push("raw_data LIKE ?");
    binds.push(`%"category":"${filters.category.replace(/"/g, "")}%`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  try {
    const countRow = await db
      .prepare(`SELECT COUNT(*) AS count FROM investment_deals ${where}`)
      .bind(...binds)
      .first<{ count: number }>();

    const { results } = await db
      .prepare(
        `SELECT id, title, slug, status, deal_type, amount_usd, announced_at,
                location_state, description, source_url, raw_data
         FROM investment_deals
         ${where}
         ORDER BY amount_usd IS NULL, amount_usd DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, limit, offset)
      .all<InvestmentDealRow>();

    return { deals: results ?? [], total: countRow?.count ?? 0 };
  } catch (error) {
    return rethrowD1OperationFailure("queryInvestmentDeals", error);
  }
}