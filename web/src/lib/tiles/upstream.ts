/** Same-origin tile proxy path (Cloud Run). */
export const TILE_PROXY_PREFIX = "/api/v1/tiles/";

/** Upstream object store base for server-side tile fetches (no trailing slash). */
export function tilesUpstreamBase(): string | undefined {
  const raw = process.env.TILES_UPSTREAM_BASE?.trim();
  if (!raw) return undefined;
  return raw.replace(/\/$/, "");
}

/** Public tile URL prefix in manifests (client; no trailing slash). */
export function tilesPublicBase(): string | undefined {
  const raw = process.env.NEXT_PUBLIC_TILES_PUBLIC_BASE_URL?.trim();
  if (!raw) return undefined;
  return raw.replace(/\/$/, "");
}

/**
 * Rewrite absolute tile URLs to the same-origin proxy when they match the configured public base.
 */
export function rewriteTileUrlForBrowser(tilesUrl: string, origin: string): string {
  const publicBase = tilesPublicBase();
  if (publicBase) {
    const prefix = `${publicBase}/`;
    if (tilesUrl.startsWith(prefix)) {
      return `pmtiles://${origin}${TILE_PROXY_PREFIX}${tilesUrl.slice(prefix.length)}`;
    }
  }
  if (tilesUrl.startsWith("http")) return `pmtiles://${tilesUrl}`;
  return `pmtiles://${origin}${tilesUrl}`;
}