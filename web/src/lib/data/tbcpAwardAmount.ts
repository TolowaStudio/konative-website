/** Coerce NTIA award amounts (the database driver may return strings) for safe arithmetic. */
export function parseAwardAmountUsd(
  v: number | string | null | undefined,
): number {
  if (v == null) return 0;
  const n =
    typeof v === "number"
      ? v
      : parseFloat(String(v).replace(/[$,]/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

export function sumAwardAmountsUsd(
  rows: ReadonlyArray<{ award_amount_usd: number | string | null | undefined }>,
): number {
  return rows.reduce((s, r) => s + parseAwardAmountUsd(r.award_amount_usd), 0);
}

/** Format a USD figure as a compact, human display string ("$2.14B", "$41.2M"). */
export function formatUsdCompact(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "—";
  if (usd >= 1_000_000_000) {
    return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  }
  if (usd >= 1_000_000) {
    return `$${(usd / 1_000_000).toFixed(1)}M`;
  }
  if (usd >= 1_000) {
    return `$${Math.round(usd / 1_000)}K`;
  }
  return `$${Math.round(usd)}`;
}