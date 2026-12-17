import type { MetadataRoute } from 'next'
import { fetchGovernorDeskStats, isGovernorsDeskPublicReady } from '../lib/governorDeskStats'
import { fetchMarketSlugsWithIndexedProjects } from '../lib/marketPageIndex'
import { MARKETS } from '../lib/marketDefinitions'
import { lastModifiedForSitemapPage } from '@/lib/seo/sitemapPageLastModified'

// Sitemap regenerates hourly so newly-published Ghost posts (Konative Dispatch
// issues and blog posts) appear without a redeploy. See STRATEGY.md B1.
export const revalidate = 3600

const BASE = 'https://konative.com'

interface GhostPostSitemapItem {
  slug: string
  updated_at: string | null
  primary_tag?: { slug?: string } | null
}

type StaticRouteDef = {
  url: string
  pageFile: string
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency']
  priority: number
}

function staticEntry(def: StaticRouteDef): MetadataRoute.Sitemap[number] {
  return {
    url: def.url,
    lastModified: lastModifiedForSitemapPage(def.pageFile),
    changeFrequency: def.changeFrequency,
    priority: def.priority,
  }
}

async function fetchGhostPosts(): Promise<GhostPostSitemapItem[]> {
  const url =
    process.env.GHOST_URL?.trim() ||
    process.env.NEXT_PUBLIC_GHOST_URL?.trim() ||
    ''
  const key =
    process.env.GHOST_CONTENT_API_KEY?.trim() ||
    process.env.NEXT_PUBLIC_GHOST_CONTENT_API_KEY?.trim() ||
    ''
  if (!url || !key) return []
  try {
    const res = await fetch(
      `${url.replace(/\/$/, '')}/ghost/api/content/posts/?key=${encodeURIComponent(
        key,
      )}&limit=500&fields=slug,updated_at&include=primary_tag&filter=${encodeURIComponent(
        'status:published',
      )}`,
      { next: { revalidate: 3600 } },
    )
    if (!res.ok) return []
    const data = (await res.json()) as { posts?: GhostPostSitemapItem[] }
    return data.posts ?? []
  } catch {
    return []
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const ghostFallback = lastModifiedForSitemapPage('src/app/(frontend)/dispatch/page.tsx')

  const [governorStats, marketSlugsWithProjects] = await Promise.all([
    fetchGovernorDeskStats().catch(() => null),
    fetchMarketSlugsWithIndexedProjects().catch(() => new Set<string>()),
  ])
  const includeGovernors = isGovernorsDeskPublicReady(governorStats)

  // --- static, high-priority pages (connectivity-first) ----------------------
  // Canonical pages only — redirected routes (e.g., /powered-land, /land/*, /capacity/*,
  // /invest, /deals, /for/tribes, /assessment, /readiness-audit) must NOT appear in sitemap.
  const staticRouteDefs: StaticRouteDef[] = [
    // Connectivity-first core pages
    { url: BASE, pageFile: 'src/app/(frontend)/page.tsx', changeFrequency: 'weekly', priority: 1.0 },
    { url: `${BASE}/connectivity`, pageFile: 'src/app/(frontend)/connectivity/page.tsx', changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/about`, pageFile: 'src/app/(frontend)/about/page.tsx', changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/data-center-connectivity`, pageFile: 'src/app/(frontend)/data-center-connectivity/page.tsx', changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/tribal`, pageFile: 'src/app/(frontend)/tribal/page.tsx', changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/ntia`, pageFile: 'src/app/(frontend)/ntia/page.tsx', changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/tribal/funding-navigator`, pageFile: 'src/app/(frontend)/tribal/funding-navigator/page.tsx', changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/tribal/funding-calendar`, pageFile: 'src/app/(frontend)/tribal/funding-calendar/page.tsx', changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/tribal/sovereignty`, pageFile: 'src/app/(frontend)/tribal/sovereignty/page.tsx', changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/tribal/carrier-check`, pageFile: 'src/app/(frontend)/tribal/carrier-check/page.tsx', changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/tools/lateral-estimator`, pageFile: 'src/app/(frontend)/tools/lateral-estimator/page.tsx', changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/tribal/grants`, pageFile: 'src/app/(frontend)/tribal/grants/page.tsx', changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/tribal/scope`, pageFile: 'src/app/(frontend)/tribal/scope/page.tsx', changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/tribal/index`, pageFile: 'src/app/(frontend)/tribal/index/page.tsx', changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE}/tribal/projects`, pageFile: 'src/app/(frontend)/tribal/projects/page.tsx', changeFrequency: 'weekly', priority: 0.85 },
    { url: `${BASE}/tribal/awards`, pageFile: 'src/app/(frontend)/tribal/awards/page.tsx', changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE}/call`, pageFile: 'src/app/(frontend)/call/page.tsx', changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/contact`, pageFile: 'src/app/(frontend)/contact/layout.tsx', changeFrequency: 'monthly', priority: 0.7 },
    { url: `${BASE}/privacy`, pageFile: 'src/app/(frontend)/privacy/page.tsx', changeFrequency: 'yearly', priority: 0.3 },
    { url: `${BASE}/terms`, pageFile: 'src/app/(frontend)/terms/page.tsx', changeFrequency: 'yearly', priority: 0.3 },
    { url: `${BASE}/map`, pageFile: 'src/app/(frontend)/map/page.tsx', changeFrequency: 'daily', priority: 0.7 },
    ...(includeGovernors
      ? [{ url: `${BASE}/governors`, pageFile: 'src/app/(frontend)/governors/page.tsx', changeFrequency: 'monthly' as const, priority: 0.7 }]
      : []),

    // Secondary intelligence and dispatch
    { url: `${BASE}/news`, pageFile: 'src/app/(frontend)/news/page.tsx', changeFrequency: 'daily', priority: 0.7 },
    { url: `${BASE}/intelligence`, pageFile: 'src/app/(frontend)/intelligence/page.tsx', changeFrequency: 'weekly', priority: 0.6 },
    { url: `${BASE}/answers`, pageFile: 'src/app/(frontend)/answers/page.tsx', changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/dispatch`, pageFile: 'src/app/(frontend)/dispatch/page.tsx', changeFrequency: 'daily', priority: 0.5 },

    // Tertiary/supporting pages
    { url: `${BASE}/markets`, pageFile: 'src/app/(frontend)/markets/page.tsx', changeFrequency: 'weekly', priority: 0.6 },
  ]

  const staticRoutes = staticRouteDefs.map(staticEntry)

  // --- per-state market pages ----------------------------------------------
  const marketPageMtime = lastModifiedForSitemapPage('src/app/(frontend)/markets/[state]/page.tsx')
  const marketRoutes: MetadataRoute.Sitemap = Object.keys(MARKETS)
    .filter((slug) => marketSlugsWithProjects.has(slug))
    .map((slug) => ({
      url: `${BASE}/markets/${slug}`,
      lastModified: marketPageMtime,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    }))

  // --- intelligence sub-pages (if any canonical deep-links exist) ---------------
  const intelligenceRoutes: MetadataRoute.Sitemap = []

  // --- Ghost-backed dynamic posts (Konative Dispatch only) -------------------
  // For connectivity-first, include /dispatch/* dynamically. Do NOT include /blog/*
  // in canonical sitemap.
  const ghostPosts = await fetchGhostPosts()
  const dispatchRoutes: MetadataRoute.Sitemap = []
  for (const p of ghostPosts) {
    if (!p.slug || p.primary_tag?.slug !== 'konative-dispatch') continue
    const lm = p.updated_at ? new Date(p.updated_at) : ghostFallback
    dispatchRoutes.push({
      url: `${BASE}/dispatch/${p.slug}`,
      lastModified: lm,
      changeFrequency: 'monthly' as const,
      priority: 0.5,
    })
  }

  return [
    ...staticRoutes,
    ...marketRoutes,
    ...intelligenceRoutes,
    ...dispatchRoutes,
  ]
}