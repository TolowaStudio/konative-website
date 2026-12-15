import { getSanityReadClient } from "@/sanity/readClient";

import { formatAsOfLabel, isOlderThanMaxAge } from "./publicContentFreshness";

export type GovernorDeskStats = {
  stalledCount: number;
  governorFocusCount: number;
  newestStalledAt?: string;
  asOfLabel: string | null;
  hideStalledStat: boolean;
};

/** Pure freshness gate for stalled-project stat visibility (KON-15). */
export function stalledStatFreshness(
  newestStalledAt: string | undefined,
  now = new Date(),
): Pick<GovernorDeskStats, "asOfLabel" | "hideStalledStat"> {
  // Missing stalledAt on records is not the same as a stale snapshot — still show counts (KON-59).
  const hideStalledStat = newestStalledAt ? isOlderThanMaxAge(newestStalledAt, now) : false;
  return {
    asOfLabel: formatAsOfLabel(newestStalledAt),
    hideStalledStat,
  };
}

/** Sitemap + hero: desk is public when governor layer has seeded capital points. */
export function isGovernorsDeskPublicReady(stats: GovernorDeskStats | null): boolean {
  if (!stats) return false;
  return stats.governorFocusCount > 0;
}

export async function fetchGovernorDeskStats(): Promise<GovernorDeskStats> {
  const client = getSanityReadClient();
  const row = await client.fetch<{
    stalled: number;
    focus: number;
    newestStalledAt?: string;
  }>(`{
    "stalled": count(*[_type == "dataCenterProject" && defined(location) && status in ["stalled","canceled","paused","blocked"]]),
    "focus": count(*[_type == "governor" && coalesce(priority, 100) <= 4 && defined(capitalLocation)]),
    "newestStalledAt": *[_type == "dataCenterProject" && defined(stalledAt)] | order(stalledAt desc)[0].stalledAt
  }`);

  const newestStalledAt =
    typeof row.newestStalledAt === "string" ? row.newestStalledAt : undefined;
  const { hideStalledStat, asOfLabel } = stalledStatFreshness(newestStalledAt);

  return {
    stalledCount: row.stalled ?? 0,
    governorFocusCount: row.focus ?? 0,
    newestStalledAt,
    asOfLabel,
    hideStalledStat,
  };
}