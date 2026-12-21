import { NextRequest, NextResponse } from 'next/server'
import { mapDealForApi, queryInvestmentDeals } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const category = params.get('category') ?? undefined
  const entityName = params.get('entity_name') ?? undefined
  const status = params.get('status') ?? undefined
  const limit = Math.min(Number(params.get('limit')) || 50, 200)
  const offset = Number(params.get('offset')) || 0

  try {
    const { deals, total } = await queryInvestmentDeals({
      category,
      entityName,
      status,
      limit,
      offset,
    })

    return NextResponse.json({
      deals: deals.map(mapDealForApi),
      total,
    })
  } catch (error) {
    console.error('Deals API error:', error)
    return NextResponse.json({ deals: [], total: 0 }, { status: 503 })
  }
}