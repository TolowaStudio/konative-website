import { getD1, rethrowD1OperationFailure } from "@/lib/db/client";
import { toCount } from "@/lib/db/count";
import { parseJsonObject } from "@/lib/db/json";
import {
  isMissingColumnError,
  readRelationColumns,
  toIsoStringOrNull,
  toNullableNumber,
} from "@/lib/db/legacy-schema";
import type { IntelDatabase } from "@/lib/db/types";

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
  /** Present on legacy Postgres schemas that store these as direct columns instead of raw_data JSON. */
  category?: string | null;
  power_capacity_mw?: number | null;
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
  const amountUsd = toNullableNumber(row.amount_usd);
  const directPower = toNullableNumber(row.power_capacity_mw);
  const rawPower = toNullableNumber(raw.power_capacity_mw);
  const category =
    typeof row.category === "string"
      ? row.category
      : typeof raw.category === "string"
        ? raw.category
        : null;

  return {
    id: String(row.id),
    entity_name: row.title,
    title: row.title,
    deal_type: row.deal_type,
    deal_value_usd: amountUsd,
    amount_usd: amountUsd,
    status: row.status,
    category,
    power_capacity_mw: directPower ?? rawPower,
    announced_at: toIsoStringOrNull(row.announced_at),
    location_state: row.location_state,
    description: row.description,
    source_url: row.source_url,
  };
}

const DEAL_COLUMNS = `id, title, slug, status, deal_type, amount_usd, announced_at,
                location_state, description, source_url, raw_data`;
// id is a tiebreaker so LIMIT/OFFSET pages never skip or repeat tied rows.
const DEAL_ORDER = "ORDER BY amount_usd IS NULL, amount_usd DESC, id";

const TITLE_COLUMNS = ["title", "entity_name"] as const;
const AMOUNT_COLUMNS = ["amount_usd", "deal_value_usd"] as const;
const DESCRIPTION_COLUMNS = ["description", "summary"] as const;
const OPTIONAL_COLUMNS = [
  "slug",
  "status",
  "deal_type",
  "announced_at",
  "location_state",
  "source_url",
  "raw_data",
  "category",
  "power_capacity_mw",
] as const;

function dealCategory(row: InvestmentDealRow): string | null {
  if (typeof row.category === "string") return row.category;
  const category = parseJsonObject(row.raw_data).category;
  return typeof category === "string" ? category : null;
}

function normalizeCheckedInRow(row: InvestmentDealRow): InvestmentDealRow {
  return {
    ...row,
    id: String(row.id),
    amount_usd: toNullableNumber(row.amount_usd),
    announced_at: toIsoStringOrNull(row.announced_at),
  };
}

async function queryLegacyInvestmentDeals(
  db: IntelDatabase,
  filters: InvestmentDealFilters,
  limit: number,
  offset: number,
  originalError: unknown,
): Promise<{ deals: InvestmentDealRow[]; total: number }> {
  const columns = await readRelationColumns(db, "investment_deals");
  const titleCol = TITLE_COLUMNS.find((c) => columns.has(c));
  if (!columns.has("id") || !titleCol) {
    throw originalError;
  }

  const amountCol = AMOUNT_COLUMNS.find((c) => columns.has(c));
  const descCol = DESCRIPTION_COLUMNS.find((c) => columns.has(c));
  const hasCategoryCol = columns.has("category");
  const hasRawDataCol = columns.has("raw_data");

  console.warn("Konative investment_deals uses legacy column names", {
    titleCol,
    amountCol: amountCol ?? null,
    descCol: descCol ?? null,
    hasCategoryCol,
  });

  if (filters.status && !columns.has("status")) {
    return { deals: [], total: 0 };
  }
  if (filters.category && !hasCategoryCol && !hasRawDataCol) {
    return { deals: [], total: 0 };
  }

  const selectCols: string[] = ["id", titleCol];
  if (amountCol) selectCols.push(amountCol);
  if (descCol) selectCols.push(descCol);
  for (const col of OPTIONAL_COLUMNS) {
    if (columns.has(col) && !selectCols.includes(col)) {
      selectCols.push(col);
    }
  }

  const conditions: string[] = [];
  const binds: Array<string | number> = [];

  if (filters.status) {
    conditions.push("status = ?");
    binds.push(filters.status);
  }
  if (filters.entityName) {
    conditions.push(`LOWER(${titleCol}) LIKE ?`);
    binds.push(`%${filters.entityName.toLowerCase()}%`);
  }
  if (filters.category && hasCategoryCol) {
    conditions.push("category = ?");
    binds.push(filters.category);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const order = amountCol
    ? `ORDER BY ${amountCol} IS NULL, ${amountCol} DESC, id`
    : "ORDER BY id";

  const mapRawRow = (row: Record<string, unknown>): InvestmentDealRow => ({
    id: String(row.id),
    title: row[titleCol] == null ? "" : String(row[titleCol]),
    slug: row.slug == null ? null : String(row.slug),
    status: row.status == null ? null : String(row.status),
    deal_type: row.deal_type == null ? null : String(row.deal_type),
    amount_usd: amountCol ? toNullableNumber(row[amountCol]) : null,
    announced_at: toIsoStringOrNull(row.announced_at),
    location_state: row.location_state == null ? null : String(row.location_state),
    description: descCol && row[descCol] != null ? String(row[descCol]) : null,
    source_url: row.source_url == null ? null : String(row.source_url),
    raw_data:
      row.raw_data == null
        ? null
        : typeof row.raw_data === "string"
          ? row.raw_data
          : JSON.stringify(row.raw_data),
    ...(hasCategoryCol
      ? { category: row.category == null ? null : String(row.category) }
      : {}),
    ...(columns.has("power_capacity_mw")
      ? { power_capacity_mw: toNullableNumber(row.power_capacity_mw) }
      : {}),
  });

  if (filters.category && !hasCategoryCol) {
    const { results } = await db
      .prepare(`SELECT ${selectCols.join(", ")} FROM investment_deals ${where} ${order}`)
      .bind(...binds)
      .all<Record<string, unknown>>();
    const matching = (results ?? [])
      .map(mapRawRow)
      .filter((row) => dealCategory(row) === filters.category);
    return { deals: matching.slice(offset, offset + limit), total: matching.length };
  }

  const countRow = await db
    .prepare(`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM investment_deals ${where}`)
    .bind(...binds)
    .first<{ count: number | string }>();

  const { results } = await db
    .prepare(
      `SELECT ${selectCols.join(", ")}
       FROM investment_deals
       ${where}
       ${order}
       LIMIT ? OFFSET ?`,
    )
    .bind(...binds, limit, offset)
    .all<Record<string, unknown>>();

  return {
    deals: (results ?? []).map(mapRawRow),
    total: toCount(countRow?.count),
  };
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
        const matching = (results ?? [])
          .map(normalizeCheckedInRow)
          .filter((row) => dealCategory(row) === filters.category);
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

      return {
        deals: (results ?? []).map(normalizeCheckedInRow),
        total: toCount(countRow?.count),
      };
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      return await queryLegacyInvestmentDeals(db, filters, limit, offset, error);
    }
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
