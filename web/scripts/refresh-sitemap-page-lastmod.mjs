#!/usr/bin/env node
/**
 * Rewrite ISO dates in sitemapPageLastModified.ts from git history.
 * Run from repo root: node web/scripts/refresh-sitemap-page-lastmod.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const sitemapPath = join(webRoot, "src/app/sitemap.ts");
const outPath = join(webRoot, "src/lib/seo/sitemapPageLastModified.ts");

const sitemapSrc = readFileSync(sitemapPath, "utf8");
const files = [...sitemapSrc.matchAll(/pageFile: '([^']+)'/g)].map((m) => m[1]);
const marketFile = "src/app/(frontend)/markets/[state]/page.tsx";
if (!files.includes(marketFile)) files.push(marketFile);

const entries = files.map((f) => {
  const iso = execSync(`git log -1 --format=%cI -- "${f}"`, { cwd: webRoot, encoding: "utf8" }).trim();
  return `  "${f}": "${iso}",`;
});

const body = `/**
 * Committed last-modified dates per page module (from \`git log -1 --format=%cI -- <file>\`).
 * Bump the ISO string in the same PR when you materially change that page.
 * Regenerate all keys: from \`web/\`, run \`npm run refresh:sitemap-lastmod\`.
 */

export const SITEMAP_PAGE_LAST_MODIFIED_ISO: Readonly<Record<string, string>> = {
${entries.join("\n")}
};

const FALLBACK_PROBE = new Date("2024-01-01T00:00:00.000Z");

/** Stable lastmod for sitemap entries (no request-time \`now\`, no runtime filesystem). */
export function lastModifiedForSitemapPage(pageFile: string): Date {
  const iso = SITEMAP_PAGE_LAST_MODIFIED_ISO[pageFile];
  if (!iso) {
    throw new Error(\`Missing sitemap lastModified for \${pageFile}\`);
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(\`Invalid sitemap lastModified ISO for \${pageFile}: \${iso}\`);
  }
  return parsed;
}

export function assertNotFallbackLastMod(date: Date, label: string): void {
  if (date.getTime() === FALLBACK_PROBE.getTime()) {
    throw new Error(\`\${label}: lastModified must not be the 2024-01-01 fallback\`);
  }
}
`;

writeFileSync(outPath, body);
console.log(`Wrote ${outPath} (${files.length} routes)`);