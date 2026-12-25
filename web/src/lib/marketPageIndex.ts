import { createClient as createSanity } from "@sanity/client";

import { MARKETS } from "./marketDefinitions";

import { stateValueMatchesMarket } from "./marketStateMatch";

function getSanityMarketsClient() {
  return createSanity({
    projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID!,
    dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || "production",
    apiVersion: "2024-01-01",
    useCdn: false,
    token: process.env.SANITY_API_TOKEN,
  });
}

type ProjectRow = {
  state?: string;
  provinceCode?: string;
  country?: string;
};

/** True when the market page has at least one indexed DC project (sitemap + robots). */
export function marketHasIndexedProjects(projectCount: number): boolean {
  return projectCount > 0;
}

function slugForProject(row: ProjectRow): string | null {
  const country = row.country ?? "US";
  for (const [slug, market] of Object.entries(MARKETS)) {
    if (market.country !== country) continue;
    const abbr = market.abbr;
    const name = market.name;
    if (row.provinceCode && normKey(row.provinceCode) === normKey(abbr)) return slug;
    if (row.state && stateValueMatchesMarket(row.state, market)) return slug;
    if (row.state && normKey(row.state) === normKey(name)) return slug;
  }
  return null;
}

function normKey(value: string): string {
  return value.trim().toUpperCase();
}

/** Market slugs with ≥1 Sanity dataCenterProject (for sitemap). */
export async function fetchMarketSlugsWithIndexedProjects(): Promise<Set<string>> {
  const sanity = getSanityMarketsClient();
  const rows = await sanity.fetch<ProjectRow[]>(
    `*[_type == "dataCenterProject" && defined(country)]{ country, state, provinceCode }`,
  );
  const slugs = new Set<string>();
  for (const row of rows) {
    const slug = slugForProject(row);
    if (slug) slugs.add(slug);
  }
  return slugs;
}