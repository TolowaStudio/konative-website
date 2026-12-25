import { requireDatabase, runScript } from "../lib/intel-db";
import { ingestAllAuthorities } from "./ingest";

async function main() {
  requireDatabase();
  const summary = await ingestAllAuthorities();
  // Keep output concise for cron logs.
  console.log(
    JSON.stringify(
      {
        ok: true,
        attempted: summary.attempted,
        insertedOrUpdated: summary.insertedOrUpdated,
        authorities: summary.authorities,
      },
      null,
      2
    )
  );
}

runScript(main);
