#!/usr/bin/env tsx
/**
 * CLI wrapper for promoteCanadaQueue — run queue ingest + Sanity promotion.
 */
import { requireDatabase, runScript } from './lib/intel-db'
import { promoteCanadaQueueToSanity } from './promoteCanadaQueue'

runScript(async () => {
  requireDatabase()
  console.log(JSON.stringify(await promoteCanadaQueueToSanity(), null, 2))
})
