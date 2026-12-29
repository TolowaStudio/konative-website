/**
 * signal-agent-ntia.ts
 *
 * Konative Signal Machine — NTIA TBCP New Award Monitor
 *
 * Polls the NTIA NBAM ArcGIS Feature Service for new TBCP awards since last run.
 * When new awards appear, creates ConnectivitySignal records (DATABASE_URI) and
 * updates the tbcp_awards table used by the Tribal Connectivity Index.
 *
 * Run: npx tsx scripts/signal-agent-ntia.ts
 * Schedule: none. Disabled 2026-12-28 (KON-6); see .github/workflows/signal-agent.yml
 */

import { requireDatabase, runScript, selectRows, upsertRows } from './lib/intel-db'
import { deriveState } from './lib/derive-state.js'

requireDatabase()

// NTIA ArcGIS Feature Service endpoints (try in order)
const NTIA_ENDPOINTS = [
  'https://services.arcgis.com/aJ16ENn1AaqdFlqx/arcgis/rest/services/TBCP_Awards/FeatureServer/0/query',
  'https://services1.arcgis.com/0MSEUqKaxRlEPj5g/arcgis/rest/services/Tribal_Broadband_Connectivity_Program/FeatureServer/0/query',
  'https://nbam.ntia.gov/server/rest/services/Hosted/TBCP_Awards/FeatureServer/0/query',
]

// BroadbandUSA award recipients page for text-based monitoring
const BROADBAND_USA_URL = 'https://broadbandusa.ntia.gov/funding-programs/tribal-broadband-connectivity/award-recipients'

async function getExistingAwardIds(): Promise<Set<string>> {
  const rows = await selectRows<{ ntia_award_id: string | null; slug: string | null }>(
    'SELECT ntia_award_id, slug FROM tbcp_awards',
  )

  const ids = new Set<string>()
  for (const row of rows) {
    if (row.ntia_award_id) ids.add(row.ntia_award_id)
    if (row.slug) ids.add(row.slug)
  }
  return ids
}

async function fetchCurrentAwards(): Promise<Record<string, unknown>[]> {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: '*',
    f: 'geojson',
    resultRecordCount: '2000',
    outSR: '4326',
    orderByFields: 'Award_Date DESC',
  })

  for (const endpoint of NTIA_ENDPOINTS) {
    try {
      const res = await fetch(`${endpoint}?${params}`, {
        headers: { 'User-Agent': 'Konative/1.0 Research Bot (jjames@tolowa.net)' },
      })
      if (!res.ok) continue

      const data = await res.json()
      if (data.features?.length > 0) {
        console.log(`  ✓ Fetched ${data.features.length} records from NTIA`)
        return data.features
      }
    } catch {
      continue
    }
  }

  return []
}

function extractSlug(properties: Record<string, unknown>): string {
  const name = (
    properties['APPLICANT_NAME'] || properties['Grantee_Name'] || properties['grantee_name'] ||
    properties['Awardee'] || properties['Name'] || 'unknown'
  ) as string

  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
}

async function main() {
  console.log('🏛️  Konative NTIA Monitor — Checking for new TBCP awards')
  console.log(`Run time: ${new Date().toISOString()}`)

  const existingIds = await getExistingAwardIds()
  console.log(`  Known awards in DB: ${existingIds.size}`)

  const features = await fetchCurrentAwards()
  if (features.length === 0) {
    console.log('  No data from NTIA endpoints today — skipping')
    return
  }

  const newFeatures = features.filter((f: Record<string, unknown>) => {
    const props = (f as { properties: Record<string, unknown> }).properties || {}
    const id = String(props['Award_Number'] || props['award_number'] || '')
    const slug = extractSlug(props)
    return !existingIds.has(id) && !existingIds.has(slug)
  })

  console.log(`  New awards detected: ${newFeatures.length}`)

  if (newFeatures.length === 0) {
    console.log('✓ No new awards since last run')
    return
  }

  // Upsert new awards to tbcp_awards. A grantee can appear once per NOFO round with the same slug;
  // one statement cannot upsert the same slug twice, so keep the larger award (as seed-tbcp-awards does).
  const candidates = newFeatures.map((f: Record<string, unknown>) => {
    const feature = f as { geometry?: { coordinates?: [number, number] }; properties: Record<string, unknown> }
    const p = feature.properties
    const slug = extractSlug(p)

    return {
      // NOTE: the live NTIA/NBAM ArcGIS source uses APPLICANT_NAME / AMOUNT_FUNDED /
      // PROJECT_TYPE_DESC / NOFO / ZIP / LAT / LON / BIA_REGION. It carries NO state
      // field, so `state` is derived from ZIP (or lat/lng) below. The legacy
      // capitalized keys are kept only as fallbacks for other possible sources.
      ntia_award_id: (p['Award_Number'] || p['award_number'] || p['OBJECTID'] || null) as string | null,
      grantee_name: (p['APPLICANT_NAME'] || p['Grantee_Name'] || p['Awardee'] || p['Name'] || 'Unknown') as string,
      tribe_name: (p['Tribe_Name'] || p['tribe_name'] || null) as string | null,
      state: deriveState(p, feature.geometry?.coordinates),
      award_amount_usd: (p['AMOUNT_FUNDED'] || p['Award_Amount'] || p['award_amount'] || null) as number | null,
      award_date: (p['Award_Date'] || p['award_date'] || null) as string | null,
      nofo_round: (p['NOFO'] || p['NOFO_Round'] || p['nofo_round'] || null) as string | null,
      project_type: (p['PROJECT_TYPE_DESC'] || p['Project_Type'] || p['project_type'] || null) as string | null,
      project_description: (p['Description'] || p['Project_Description'] || null) as string | null,
      lat: feature.geometry?.coordinates?.[1] ?? (p['LAT'] as number | undefined) ?? null,
      lng: feature.geometry?.coordinates?.[0] ?? (p['LON'] as number | undefined) ?? null,
      households_served: (p['Households_Served'] || p['households'] || null) as number | null,
      slug,
      raw_properties: p,
    }
  })
  const bySlug = new Map<string, (typeof candidates)[number]>()
  for (const award of candidates) {
    const kept = bySlug.get(award.slug)
    if (!kept || (award.award_amount_usd ?? 0) > (kept.award_amount_usd ?? 0)) bySlug.set(award.slug, award)
  }
  const awards = [...bySlug.values()]

  await upsertRows('tbcp_awards', awards, { onConflict: 'slug' })

  // Create signal records for new awards
  const signals = awards.map(a => ({
    signal_id: `ntia_tbcp_${a.slug}`,
    source: 'ntia_tbcp',
    lane: 'tribal',
    entity_name: a.grantee_name,
    location_state: a.state,
    location_lat: a.lat,
    location_lng: a.lng,
    signal_type: 'tbcp_award',
    estimated_mrc_band: null,
    capacity_mw: null,
    description: `New TBCP award: ${a.grantee_name} — $${(a.award_amount_usd || 0).toLocaleString()} for ${a.project_type || 'tribal broadband'} in ${a.state || 'TBD'}`,
    source_url: BROADBAND_USA_URL,
    raw_data: a as unknown as Record<string, unknown>,
    discovered_at: new Date().toISOString(),
    map_permalink: a.lat && a.lng ? `https://konative.com/map?lat=${a.lat}&lng=${a.lng}&zoom=10` : null,
    status: 'new',
  }))

  await upsertRows('connectivity_signals', signals, { onConflict: 'signal_id', ignoreDuplicates: true })

  console.log(`\n✅ Processed ${awards.length} new TBCP awards`)
  console.log('\n🆕 New awards:')
  awards.forEach(a => {
    console.log(`  - ${a.grantee_name} | ${a.state} | $${(a.award_amount_usd || 0).toLocaleString()}`)
  })
}

runScript(main)
