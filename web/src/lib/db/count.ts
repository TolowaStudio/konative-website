/**
 * Coerce a COUNT(*) / integer column to a JS number.
 *
 * node-postgres returns BIGINT (what COUNT(*) yields) as a string, so a literal
 * "0" is truthy and a `!count` emptiness check silently passes on Cloud SQL while
 * behaving correctly on D1. Every count read goes through here so "empty" means
 * the same thing on both runtimes. A missing or non-numeric value throws rather
 * than being read as zero.
 */
export function toCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n)) {
    throw new Error(`Expected a numeric count, received ${JSON.stringify(value)}`);
  }
  return n;
}
