import { NextResponse } from 'next/server'
import { createClient as createSanity } from '@sanity/client'
import {
  CloudflareBindingUnavailableError,
  DatabaseUnavailableError,
  countDcFacilities,
  countGenerationPipeline,
  countIndexedWaterSites,
  countNetworkFacilities,
} from '@/lib/db'
import { getKonativeDataRuntime } from '@/lib/db/runtime'
import { PostgresDatabaseUnavailableError } from '@/lib/db/postgres-errors'

export const dynamic = 'force-dynamic'

const sanity = createSanity({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID!,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: false,
})

export async function GET() {
  // Sanity counts (editorial)
  const sanityPromise = sanity.fetch(`{
    "articleCount": count(*[_type == "newsItem"]),
    "feedCount": count(*[_type == "newsSource" && active == true]),
    "dealCount": count(*[_type == "landSubmission" && status == "active"])
  }`).catch(() => ({ articleCount: 0, feedCount: 0, dealCount: 0 }))

  try {
    const [stats, fac, gen, water, net] = await Promise.all([
      sanityPromise,
      countDcFacilities(),
      countGenerationPipeline(),
      countIndexedWaterSites(),
      countNetworkFacilities(),
    ])

    const body = {
      articleCount: stats.articleCount ?? 0,
      feedCount: stats.feedCount ?? 0,
      dealCount: stats.dealCount ?? 0,
      facilitiesScored: fac,
      generatorsTracked: gen,
      waterSitesIndexed: water,
      networkNodesIndexed: net,
    }

    // Fail closed: an empty required intel table means the database was wiped or
    // never migrated, which must not look healthy. Water has no table of its own
    // (count comes from the data_sources registry) so it is reported, not gated.
    const emptyTables = [
      ['dc_facilities', fac],
      ['generation_pipeline', gen],
      ['network_facilities', net],
    ]
      .filter(([, count]) => !count)
      .map(([table]) => table as string)

    if (emptyTables.length > 0) {
      console.error('Konative health: required intel tables are empty', {
        operation: 'GET /api/v1/health',
        emptyTables,
      })
      return NextResponse.json(
        { error: 'intel tables empty', emptyTables, ...body },
        { status: 503 },
      )
    }

    return NextResponse.json(body)
  } catch (error) {
    const dependency = resolveHealthDependency(error)
    console.error('Konative health dependency failure', {
      dependency,
      operation: 'GET /api/v1/health',
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: `${dependency} dependency unavailable`, dependency },
      { status: 503 },
    )
  }
}

function resolveHealthDependency(error: unknown): 'postgres' | 'D1' {
  if (
    error instanceof DatabaseUnavailableError ||
    error instanceof PostgresDatabaseUnavailableError
  ) {
    return 'postgres'
  }
  if (error instanceof CloudflareBindingUnavailableError) {
    return 'D1'
  }
  const runtime = getKonativeDataRuntime()
  if (runtime === 'postgres' || runtime === 'unconfigured-node') {
    return 'postgres'
  }
  return 'D1'
}