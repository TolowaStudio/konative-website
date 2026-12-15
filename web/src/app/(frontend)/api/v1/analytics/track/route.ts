import { NextRequest, NextResponse } from 'next/server'
import { persistAnalyticsEvent } from '@/lib/analytics/persistEvent'
import { incrementSponsorshipCounter } from '@/lib/db'

export async function POST(request: NextRequest) {
  let body: {
    event_type?: string
    entity_type?: string
    entity_id?: string
    metadata?: Record<string, unknown>
  }
  try {
    body = await request.json()
  } catch {
    return new NextResponse(null, { status: 400 })
  }

  const { event_type, entity_type, entity_id, metadata } = body

  if (!event_type || !entity_type || !entity_id) {
    return new NextResponse(null, { status: 400 })
  }

  try {
    await persistAnalyticsEvent({
      event_type,
      entity_type,
      entity_id,
      metadata: metadata || {},
    })
  } catch (error) {
    console.error('[analytics/track] analytics event persist failed:', error)
    return new NextResponse(null, { status: 500 })
  }

  if (
    entity_type === 'sponsorship_placement' &&
    (event_type === 'sponsor_impression' || event_type === 'sponsor_click')
  ) {
    const field = event_type === 'sponsor_impression' ? 'impressions' : 'clicks'
    let ok = false
    try {
      ok = await incrementSponsorshipCounter(entity_id, field)
    } catch (error) {
      console.error(`[analytics/track] database error incrementing ${field} for ${entity_id}:`, error)
      return new NextResponse(null, { status: 500 })
    }
    if (!ok) {
      console.error(
        `[analytics/track] no sponsorship_placement ${entity_id} to increment ${field}`,
      )
      return new NextResponse(null, { status: 500 })
    }
  }

  return new NextResponse(null, { status: 204 })
}