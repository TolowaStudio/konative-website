/**
 * Seed network_facilities from PeeringDB.
 *
 * Source: https://www.peeringdb.com/api/fac
 * Free, no auth required. Full dump ~2,500 facilities globally.
 *
 * Usage (from web/, with DATABASE_URI in .env.local):
 *   npx tsx --env-file=.env.local scripts/seed-peeringdb.ts
 *
 * Optionally filter to North America only:
 *   PEERINGDB_COUNTRY=US,CA npx tsx scripts/seed-peeringdb.ts
 */

import { recordIngest, requireDatabase, runScript, upsertRows } from "./lib/intel-db";

requireDatabase();

const COUNTRY_FILTER = (process.env.PEERINGDB_COUNTRY ?? "US,CA,MX")
  .split(",")
  .map((c) => c.trim().toUpperCase());

interface PdbFacility {
  id: number;
  name: string;
  org_name: string;
  city: string;
  state: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  net_count: number;
  ix_count: number;
  carrier_count: number;
  status: string;
}

async function fetchAll(): Promise<PdbFacility[]> {
  const url = "https://www.peeringdb.com/api/fac?depth=0";
  console.log("Fetching PeeringDB facilities…");
  const res = await fetch(url, {
    headers: { "User-Agent": "konative-ingest/1.0 (konative.com)" },
  });
  if (!res.ok) throw new Error(`PeeringDB HTTP ${res.status}`);
  const data = (await res.json()) as { data: PdbFacility[] };
  return data.data;
}

async function main() {
  const all = await fetchAll();
  console.log(`  ${all.length} total facilities from PeeringDB`);

  const filtered = all.filter(
    (f) =>
      COUNTRY_FILTER.includes(f.country?.toUpperCase()) &&
      f.latitude != null &&
      f.longitude != null
  );
  console.log(`  ${filtered.length} after filtering to ${COUNTRY_FILTER.join(",")} with coordinates`);

  const records = filtered.map((f) => ({
    pdb_id: f.id,
    name: f.name,
    org_name: f.org_name ?? null,
    city: f.city ?? null,
    state: f.state ?? null,
    country: f.country ?? null,
    net_count: f.net_count ?? 0,
    ix_count: f.ix_count ?? 0,
    carrier_count: f.carrier_count ?? 0,
    status: f.status ?? "ok",
    location: `POINT(${f.longitude} ${f.latitude})`,
  }));

  const { length: inserted } = await upsertRows("network_facilities", records, { onConflict: "pdb_id" });
  console.log("  ✓ Done.");

  await recordIngest({ key: "peeringdb", name: "PeeringDB Facilities" }, inserted);

  console.log(`\nPeeringDB seed complete. ${inserted} network facilities upserted.`);
}

runScript(main);
