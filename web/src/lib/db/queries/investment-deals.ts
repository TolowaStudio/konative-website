import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { parseJsonObject } from "@/lib/db/json";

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

/** Largest page a single query returns. */
export const MAX_DEALS_PAGE = 200;

/** API/dashboard shape with legacy field names. */
export function mapDealForApi(row: InvestmentDealRow) {
  const raw = parseJsonObject(row.raw_data);
  return {
    id: row.id,
    entity_name: row.title,
    title: row.title,
    deal_type: row.deal_type,
    deal_value_usd: row.amount_usd,
    amount_usd: row.amount_usd,
    status: row.status,
    category: typeof raw.category === "string" ? raw.category : null,
    power_capacity_mw:
      typeof raw.power_capacity_mw === "number" ? raw.power_capacity_mw : null,
    announced_at: row.announced_at,
    location_state: row.location_state,
    description: row.description,
    source_url: row.source_url,
  };
}

const DEAL_COLUMNS = `id, title, slug, status, deal_type, amount_usd, announced_at,
                location_state, description, source_url, raw_data`;
// id is a tiebreaker so LIMIT/OFFSET pages never skip or repeat tied rows.
const DEAL_ORDER = "ORDER BY amount_usd IS NULL, amount_usd DESC, id";

function dealCategory(row: InvestmentDealRow): string | null {
  const category = parseJsonObject(row.raw_data).category;
  return typeof category === "string" ? category : null;
}

export async function queryInvestmentDeals(
  filters: InvestmentDealFilters = {},
): Promise<{ deals: InvestmentDealRow[]; total: number }> {
  const db = await getD1();
  const limit = Math.min(Math.max(filters.limit ?? 50, 0), MAX_DEALS_PAGE);
  const offset = Math.max(filters.offset ?? 0, 0);

  const conditions: string[] = [];
  const binds: Array<string | number> = [];

  if (filters.status) {
    conditions.push("status = ?");
    binds.push(filters.status);
  }
  if (filters.entityName) {
    // LIKE is case-insensitive on SQLite/D1 but case-sensitive on Postgres: lower both sides.
    conditions.push("LOWER(title) LIKE ?");
    binds.push(`%${filters.entityName.toLowerCase()}%`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  try {
    if (filters.category) {
      // `category` lives inside the raw_data JSON TEXT column. A LIKE on the raw
      // text cannot match the exact value (it also hits `fiber-optic` and breaks on
      // whitespace after the colon), and json_extract is not portable across D1 and
      // Postgres. Match the parsed value exactly instead; the deals table is small.
      const { results } = await db
        .prepare(`SELECT ${DEAL_COLUMNS} FROM investment_deals ${where} ${DEAL_ORDER}`)
        .bind(...binds)
        .all<InvestmentDealRow>();
      const matching = (results ?? []).filter((row) => dealCategory(row) === filters.category);
      return { deals: matching.slice(offset, offset + limit), total: matching.length };
    }

    const countRow = await db
      .prepare(`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM investment_deals ${where}`)
      .bind(...binds)
      .first<{ count: number | string }>();

    const { results } = await db
      .prepare(
        `SELECT ${DEAL_COLUMNS}
         FROM investment_deals
         ${where}
         ${DEAL_ORDER}
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, limit, offset)
      .all<InvestmentDealRow>();

    return { deals: results ?? [], total: toCount(countRow?.count) };
  } catch (error) {
    return rethrowD1OperationFailure("queryInvestmentDeals", error);
  }
}

/**
 * Every deal matching the filters, paged internally. The dashboard tracker has
 * no pagination UI, so it must see the whole table, not the first page.
 */
export async function queryAllInvestmentDeals(
  filters: Omit<InvestmentDealFilters, "limit" | "offset"> = {},
): Promise<{ deals: InvestmentDealRow[]; total: number }> {
  const deals: InvestmentDealRow[] = [];
  let total = 0;
  for (;;) {
    const page = await queryInvestmentDeals({
      ...filters,
      limit: MAX_DEALS_PAGE,
      offset: deals.length,
    });
    total = page.total;
    deals.push(...page.deals);
    if (page.deals.length === 0 || deals.length >= total) break;
  }
  return { deals, total };
}
