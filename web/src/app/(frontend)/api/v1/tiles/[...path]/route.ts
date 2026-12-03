import { NextRequest, NextResponse } from 'next/server'
import { tilesUpstreamBase } from '@/lib/tiles/upstream'

// Proxy remote PMTiles through the app origin so browsers avoid cross-origin fetch limits.

export const dynamic = 'force-dynamic'

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type',
    },
  })
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const upstreamBase = tilesUpstreamBase()
  if (!upstreamBase) {
    return NextResponse.json({ error: 'tile upstream not configured (TILES_UPSTREAM_BASE)' }, { status: 503 })
  }

  const { path } = await params
  const upstreamUrl = `${upstreamBase}/${path.join('/')}`

  const upstream: HeadersInit = {}
  const range = req.headers.get('Range')
  if (range) upstream['Range'] = range

  try {
    const remote = await fetch(upstreamUrl, {
      headers: upstream,
      next: { revalidate: 86400 },
    })

    const out = new Headers({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Range, Content-Type',
      'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, ETag',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=3600',
    })

    for (const h of ['Content-Type', 'Content-Range', 'Content-Length', 'Accept-Ranges', 'ETag']) {
      const v = remote.headers.get(h)
      if (v) out.set(h, v)
    }

    return new NextResponse(remote.body, { status: remote.status, headers: out })
  } catch {
    return NextResponse.json({ error: 'tile fetch failed' }, { status: 502 })
  }
}