/**
 * Committed last-modified dates per page module (from `git log -1 --format=%cI -- <file>`).
 * Bump the ISO string in the same PR when you materially change that page.
 * Regenerate all keys: from `web/`, run `npm run refresh:sitemap-lastmod`.
 */

export const SITEMAP_PAGE_LAST_MODIFIED_ISO: Readonly<Record<string, string>> = {
  "src/app/(frontend)/page.tsx": "2026-12-03T23:11:01Z",
  "src/app/(frontend)/connectivity/page.tsx": "2026-12-03T23:11:01Z",
  "src/app/(frontend)/about/page.tsx": "2026-12-03T23:11:01Z",
  "src/app/(frontend)/data-center-connectivity/page.tsx": "2026-12-03T23:11:01Z",
  "src/app/(frontend)/tribal/page.tsx": "2026-12-04T04:49:51Z",
  "src/app/(frontend)/ntia/page.tsx": "2026-12-03T23:11:01Z",
  "src/app/(frontend)/tribal/funding-navigator/page.tsx": "2026-11-26T23:57:39Z",
  "src/app/(frontend)/tribal/funding-calendar/page.tsx": "2026-12-15T04:01:38Z",
  "src/app/(frontend)/tribal/sovereignty/page.tsx": "2026-12-15T04:01:38Z",
  "src/app/(frontend)/tribal/carrier-check/page.tsx": "2026-11-26T23:57:39Z",
  "src/app/(frontend)/tools/lateral-estimator/page.tsx": "2026-11-26T23:57:39Z",
  "src/app/(frontend)/tribal/grants/page.tsx": "2026-11-26T23:57:39Z",
  "src/app/(frontend)/tribal/scope/page.tsx": "2026-08-15T00:15:51-07:00",
  "src/app/(frontend)/tribal/index/page.tsx": "2026-12-10T04:59:39Z",
  "src/app/(frontend)/tribal/projects/page.tsx": "2026-12-10T04:59:39Z",
  "src/app/(frontend)/tribal/awards/page.tsx": "2026-12-10T04:59:39Z",
  "src/app/(frontend)/call/page.tsx": "2026-11-26T23:57:39Z",
  "src/app/(frontend)/contact/layout.tsx": "2026-11-24T02:07:52Z",
  "src/app/(frontend)/privacy/page.tsx": "2026-12-15T04:01:38Z",
  "src/app/(frontend)/terms/page.tsx": "2026-12-15T04:01:38Z",
  "src/app/(frontend)/map/page.tsx": "2026-07-03T14:30:47-07:00",
  "src/app/(frontend)/governors/page.tsx": "2026-12-10T04:59:39Z",
  "src/app/(frontend)/news/page.tsx": "2026-12-10T04:59:39Z",
  "src/app/(frontend)/intelligence/page.tsx": "2026-12-10T04:59:39Z",
  "src/app/(frontend)/answers/page.tsx": "2026-12-04T04:49:51Z",
  "src/app/(frontend)/dispatch/page.tsx": "2026-08-15T00:15:51-07:00",
  "src/app/(frontend)/markets/page.tsx": "2026-12-10T04:59:18Z",
  "src/app/(frontend)/markets/[state]/page.tsx": "2026-12-10T04:59:18Z",
};

const FALLBACK_PROBE = new Date("2024-01-01T00:00:00.000Z");

/** Stable lastmod for sitemap entries (no request-time `now`, no runtime filesystem). */
export function lastModifiedForSitemapPage(pageFile: string): Date {
  const iso = SITEMAP_PAGE_LAST_MODIFIED_ISO[pageFile];
  if (!iso) {
    throw new Error(`Missing sitemap lastModified for ${pageFile}`);
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid sitemap lastModified ISO for ${pageFile}: ${iso}`);
  }
  return parsed;
}

export function assertNotFallbackLastMod(date: Date, label: string): void {
  if (date.getTime() === FALLBACK_PROBE.getTime()) {
    throw new Error(`${label}: lastModified must not be the 2024-01-01 fallback`);
  }
}