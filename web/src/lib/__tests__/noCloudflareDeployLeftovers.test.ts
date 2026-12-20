import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

const FORBIDDEN_REPO_PATHS = [
  ".github/workflows/refresh-tiles.yml",
  // ingest-weekly.yml is kept dispatch-only (KON-7) — not a Cloudflare/wrangler deploy leftover.
  "scripts/cloudflare-clear-konative-cron.mjs",
  "scripts/migrate-tiles-to-r2.sh",
  "web/wrangler.jsonc",
  "web/open-next.config.ts",
  "web/scripts/d1-provision.mjs",
  ["web/scripts/migrate-", "supa", "base-to-d1.mjs"].join(""),
  "web/src/lib/db/worker-bindings.ts",
  "workers/konative-cron",
];

const FORBIDDEN_PACKAGE_DEPS = ["wrangler", "@opennextjs/cloudflare"];

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name === ".next") continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

describe("no Cloudflare / wrangler deploy leftovers in repo", () => {
  it("does not contain forbidden paths", () => {
    for (const rel of FORBIDDEN_REPO_PATHS) {
      expect(existsSync(path.join(repoRoot, rel))).toBe(false);
    }
  });

  it("web/package.json has no wrangler or OpenNext Cloudflare deps", () => {
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "web/package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const dep of FORBIDDEN_PACKAGE_DEPS) {
      expect(pkg.dependencies?.[dep]).toBeUndefined();
      expect(pkg.devDependencies?.[dep]).toBeUndefined();
    }
  });

  it("source tree has no hardcoded r2.dev tile hosts", () => {
    const roots = [
      path.join(repoRoot, "web/src"),
      path.join(repoRoot, "web/scripts"),
      path.join(repoRoot, "web/public/tiles"),
    ];
    const hits: string[] = [];
    for (const root of roots) {
      if (!existsSync(root)) continue;
      for (const file of walkFiles(root)) {
        if (!/\.(ts|tsx|mjs|js|json)$/.test(file)) continue;
        if (file.includes("__tests__")) continue;
        // LEGACY_R2_TILES_CDN rewrites retired R2 manifest URLs at runtime (TOL-316).
        if (file.endsWith(`${path.sep}web${path.sep}src${path.sep}lib${path.sep}tiles${path.sep}constants.ts`)) {
          continue;
        }
        const text = readFileSync(file, "utf8");
        if (text.includes("r2.dev") || text.includes("r2.cloudflarestorage.com")) {
          hits.push(path.relative(repoRoot, file));
        }
      }
    }
    expect(hits).toEqual([]);
  });
});