import type { IntelDatabase } from "@/lib/db/types";

/**
 * Helpers for tolerating pre-migration Postgres column/type differences against
 * the checked-in schema (web/d1/migrations and web/db/migrations) without
 * weakening fail-closed behavior.
 *
 * Every identifier placed into fallback SQL must come from a fixed TypeScript
 * allowlist in the calling query module; information_schema is consulted only
 * to pick which allowlisted names exist on the live table/view.
 */

interface DbErrorLike {
  code?: unknown;
  message?: unknown;
}

export function isMissingColumnError(error: unknown): boolean {
  const e = error as DbErrorLike | null;
  return (
    e?.code === "42703" ||
    (typeof e?.message === "string" && /column .* does not exist/i.test(e.message))
  );
}

export function isBooleanIntMismatchError(error: unknown): boolean {
  const e = error as DbErrorLike | null;
  return (
    e?.code === "42883" ||
    (typeof e?.message === "string" &&
      /operator does not exist:\s*(boolean\s*=\s*integer|integer\s*=\s*boolean)/i.test(
        e.message,
      ))
  );
}

export function isInvalidTextRepresentationError(error: unknown): boolean {
  const e = error as DbErrorLike | null;
  return (
    e?.code === "22P02" ||
    (typeof e?.message === "string" && /invalid input syntax for type/i.test(e.message))
  );
}

export function isSchemaMismatchError(error: unknown): boolean {
  return isMissingColumnError(error) || isBooleanIntMismatchError(error);
}

/**
 * Inspect the live Postgres columns (and their lowercase data types) for a
 * table or view, in the schemas an unqualified name resolves to (search_path), so a
 * same-named relation elsewhere cannot contribute columns. Returns an empty map if
 * the relation does not exist.
 */
export async function readRelationColumns(
  db: IntelDatabase,
  relationName: string,
): Promise<Map<string, string>> {
  const { results } = await db
    .prepare(
      `SELECT column_name, data_type
       FROM information_schema.columns
       WHERE table_name = ?
         AND table_schema = ANY (current_schemas(false))`,
    )
    .bind(relationName)
    .all<{ column_name: string; data_type?: string | null }>();

  const columns = new Map<string, string>();
  for (const row of results ?? []) {
    if (typeof row.column_name === "string" && !columns.has(row.column_name)) {
      columns.set(row.column_name, (row.data_type ?? "").toLowerCase());
    }
  }
  return columns;
}

/**
 * Coerce a numeric column (including node-postgres NUMERIC/BIGINT strings) to a
 * finite JS number or null. Never invents 0 for missing/invalid values.
 */
export function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Normalize SQLite integer (0/1) and Postgres boolean (true/false) flags. */
export function toBooleanFlag(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true" || value === "t";
}

/** Normalize TEXT timestamps and node-postgres Date objects to ISO strings. */
export function toIsoStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return String(value);
}
