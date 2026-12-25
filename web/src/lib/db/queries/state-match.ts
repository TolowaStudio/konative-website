/**
 * Normalised values a `state` column may hold for one market: the 2-letter
 * abbreviation and, optionally, the full name. Upper-cased and trimmed so the
 * comparison `UPPER(TRIM(state)) IN (...)` is an exact match on both SQLite (whose
 * LIKE is case-insensitive) and Postgres (whose LIKE is not).
 */
export function stateMatchValues(stateAbbr: string, stateName?: string): string[] {
  const values = [stateAbbr, stateName]
    .map((v) => v?.trim().toUpperCase())
    .filter((v): v is string => !!v);
  if (values.length === 0) throw new Error("A state abbreviation is required");
  return [...new Set(values)];
}
