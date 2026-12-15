/** Exact jurisdiction matching for /markets Supabase + in-memory filters (KON-59). */

export type MarketJurisdiction = {
  abbr: string;
  name: string;
  country: string;
};

const US_STATE_NAME_BY_ABBR: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  DC: "District of Columbia",
};

function norm(value: string): string {
  return value.trim();
}

function normKey(value: string): string {
  return norm(value).toUpperCase();
}

/** Acceptable exact `state` column values for a market (no substring / ilike). */
export function marketStateExactValues(market: MarketJurisdiction): string[] {
  const abbr = norm(market.abbr);
  const name = norm(market.name);
  const out = new Set<string>([abbr, name]);
  if (market.country === "US") {
    const full = US_STATE_NAME_BY_ABBR[abbr.toUpperCase()];
    if (full) out.add(full);
  }
  return [...out];
}

export function stateValueMatchesMarket(stateValue: string | null | undefined, market: MarketJurisdiction): boolean {
  const raw = norm(stateValue ?? "");
  if (!raw) return false;
  const allowed = new Set(marketStateExactValues(market).map(normKey));
  return allowed.has(normKey(raw));
}

export function filterRowsForMarket<T extends { state?: string | null }>(
  rows: T[],
  market: MarketJurisdiction,
): T[] {
  return rows.filter((row) => stateValueMatchesMarket(row.state, market));
}