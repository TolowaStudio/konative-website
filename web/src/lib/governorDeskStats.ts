import { getSanityReadClient } from "@/sanity/readClient";

import { formatAsOfLabel, isOlderThanMaxAge } from "./publicContentFreshness";

export type GovernorDeskStats = {
  stalledCount: number;
  governorFocusCount: number;
  newestStalledAt?: string;
  asOfLabel: string | null;
  hideStalledStat: boolean;
};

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
  const hideStalledStat = isOlderThanMaxAge(newestStalledAt);

  return {
    stalledCount: row.stalled ?? 0,
    governorFocusCount: row.focus ?? 0,
    newestStalledAt,
    asOfLabel: formatAsOfLabel(newestStalledAt),
    hideStalledStat,
  };
}