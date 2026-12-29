import { NextRequest, NextResponse } from 'next/server'
import { loadEia860m, SourcesFailedError } from '../../../../../scripts/lib/eia860m-load'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    return NextResponse.json({ ok: true, ...(await loadEia860m()) })
  } catch (err) {
    console.error('[ingest-eia860m] failed', err)
    const sources = err instanceof SourcesFailedError ? err.failures : undefined
    return NextResponse.json({ ok: false, error: String(err), sources }, { status: sources ? 502 : 500 })
  }
}
