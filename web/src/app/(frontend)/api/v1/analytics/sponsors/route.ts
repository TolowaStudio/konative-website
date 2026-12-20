import { NextRequest, NextResponse } from 'next/server'
import { querySponsorshipPlacements } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const fromDate = params.get('from_date') ?? undefined
  const toDate = params.get('to_date') ?? undefined
  const sponsorName = params.get('sponsor_name') ?? undefined

  try {
    const d1Rows = await querySponsorshipPlacements({ fromDate, toDate, sponsorName })
    const placements = (d1Rows ?? []).map((p) => ({
      ...p,
      is_active: Boolean(p.is_active),
      ctr:
        (p.impressions ?? 0) > 0
          ? (((p.clicks ?? 0) / (p.impressions ?? 1)) * 100).toFixed(2) + '%'
          : '0%',
    }))
    return NextResponse.json({ placements })
  } catch (error) {
    console.error('Sponsor analytics error:', error)
    return NextResponse.json({ placements: [] }, { status: 503 })
  }
}