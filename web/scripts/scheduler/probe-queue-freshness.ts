/**
 * Public production probe for Supabase interconnection_queue freshness (KON-7).
 * No secrets. Hits https://konative.com/api/v1/queue at authority centroid points.
 */
const SITE = "https://konative.com";

const PROBES = [
  { authority: "IESO", lat: 43.65, lng: -79.38 },
  { authority: "AESO", lat: 53.5, lng: -113.5 },
  { authority: "HQ", lat: 46.8, lng: -71.2 },
  { authority: "BCH", lat: 49.28, lng: -123.12 },
] as const;

interface QueueRow {
  authority: string;
  lastUpdated: string;
}

interface QueueResponse {
  rows?: QueueRow[];
}

async function probeAuthority(authority: string, lat: number, lng: number) {
  const url = `${SITE}/api/v1/queue?lat=${lat}&lng=${lng}&radius_km=500`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${authority}: HTTP ${res.status}`);
  const body = (await res.json()) as QueueResponse;
  const rows = (body.rows ?? []).filter((r) => r.authority === authority);
  let maxLastUpdated: string | null = null;
  for (const row of rows) {
    if (!maxLastUpdated || row.lastUpdated > maxLastUpdated) maxLastUpdated = row.lastUpdated;
  }
  return { authority, rowCount: rows.length, maxLastUpdated };
}

async function main() {
  const results = [];
  for (const p of PROBES) {
    results.push(await probeAuthority(p.authority, p.lat, p.lng));
  }
  console.log(JSON.stringify({ probedAt: new Date().toISOString(), site: SITE, results }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});