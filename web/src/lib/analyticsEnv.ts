/** `hostname` lets server code (webhooks) classify the deploy it runs on; the browser reads window. */
export function analyticsEnv(hostname?: string): 'prod' | 'preview' {
  const host = hostname ?? (typeof window !== 'undefined' ? window.location.hostname : undefined)
  if (host !== undefined) {
    if (host === 'konative.com' || host === 'www.konative.com') return 'prod'
    if (host.endsWith('.run.app') || host.includes('localhost')) return 'preview'
  }
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return 'prod'
  if (process.env.NODE_ENV === 'production') return 'prod'
  return 'preview'
}

export const SITE_SUPER_PROPERTIES = {
  site: 'konative.com',
  venture: 'konative',
} as const
