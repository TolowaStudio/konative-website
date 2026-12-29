/**
 * Seed generation_pipeline from EIA-860M (Monthly Preliminary Electric Generator Inventory).
 * The same load GET /api/ingest-eia860m runs; see lib/eia860m-load.ts for the sources.
 *
 * Usage (from web/, with DATABASE_URI in .env.local):
 *   npx tsx --env-file=.env.local scripts/seed-eia860m.ts
 *
 * Optionally load one workbook instead of the usual sources (never an older month):
 *   EIA860M_URL=https://... npx tsx scripts/seed-eia860m.ts
 */

import { loadEia860m } from "./lib/eia860m-load";
import { requireDatabase, runScript } from "./lib/intel-db";

requireDatabase();

runScript(async () => {
  const result = await loadEia860m({ overrideUrl: process.env.EIA860M_URL });
  if (result.skipped) {
    console.log(`Skipped, nothing changed: ${result.reason}`);
    return;
  }
  console.log(`EIA-860M ${result.month} from ${result.source}: ${result.rows} planned generators loaded.`);
});
