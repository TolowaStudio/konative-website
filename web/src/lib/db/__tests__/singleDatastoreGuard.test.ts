import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * KON-6 regression: nothing under web/src may reference the retired third-party
 * database, the dual-source fallback layer must stay deleted, and neither the seed /
 * ingest scripts nor the dependencies, workflows and image may bring its client or keys back.
 *
 * This file is scanned like every other file, so every forbidden literal is
 * assembled from fragments at runtime. The whole-tree `grep -rni` for the retired
 * vendor name over web/src therefore returns nothing, this file included.
 */
const join2 = (...parts: string[]) => parts.join("");

const RETIRED_VENDOR = join2("supa", "base");
const FALLBACK_IDENTIFIERS = [
  join2("isD1", "TbcpReady"),
  join2("isD1", "QueueReady"),
  join2("isD1", "SponsorshipReady"),
  join2("count", "WithFallback"),
  join2("read", "With", "Supa", "baseFallback"),
  join2("note", "Supa", "baseFallback"),
];

const webRoot = join(import.meta.dirname, "../../../..");
const srcRoot = join(webRoot, "src");
const repoRoot = join(webRoot, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|json|css|md|sql)$/.test(name)) out.push(full);
  }
  return out;
}

describe("KON-6: web/src is free of the retired external database", () => {
  const files = walk(srcRoot);

  it("scans a non-trivial number of files, including this one", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map((f) => relative(webRoot, f))).toContain(
      join("src", "lib", "db", "__tests__", "singleDatastoreGuard.test.ts"),
    );
  });

  it("no file under web/src mentions the retired vendor (case-insensitive)", () => {
    const offenders = files
      .filter((f) => readFileSync(f, "utf8").toLowerCase().includes(RETIRED_VENDOR))
      .map((f) => relative(webRoot, f));
    expect(offenders).toEqual([]);
  });

  it("the dual-source fallback layer is gone", () => {
    const offenders = files
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return FALLBACK_IDENTIFIERS.some((id) => text.includes(id));
      })
      .map((f) => relative(webRoot, f));
    expect(offenders).toEqual([]);
  });
});

describe("KON-6: scripts, dependencies and deploy are free of the retired database's client and keys", () => {
  const mentionsVendor = (path: string) =>
    readFileSync(path, "utf8").toLowerCase().includes(RETIRED_VENDOR);
  const inRepo = (...paths: string[]) => paths.map((p) => join(repoRoot, p));
  const offendersIn = (paths: string[]) =>
    paths.filter(mentionsVendor).map((p) => relative(repoRoot, p));

  it("the client package is in neither package.json nor the lockfile", () => {
    expect(offendersIn(inRepo("web/package.json", "web/package-lock.json"))).toEqual([]);
  });

  it("no seed or ingest script uses the client, its REST endpoint or its keys", () => {
    // SQL files are left out: they are the historical record of the live table definitions.
    const scripts = walk(join(webRoot, "scripts")).filter((f) => /\.(ts|js|mjs)$/.test(f));
    expect(scripts.length).toBeGreaterThan(50);
    expect(offendersIn(scripts)).toEqual([]);
  });

  it("the image, boot loader and provisioning supply none of its variables", () => {
    expect(
      offendersIn(
        inRepo(
          "web/Dockerfile",
          "web/docker/boot.mjs",
          "web/docker/phase-secrets.mjs",
          "web/cloudbuild.posthog.yaml",
          "web/.env.example",
          "web/.env.local.example",
          "scripts/gcp-provision-konative.sh",
        ),
      ),
    ).toEqual([]);
  });

  it("workflows name its variables only to delete them from the service", () => {
    const dir = join(repoRoot, ".github/workflows");
    const offenders = readdirSync(dir).flatMap((name) =>
      readFileSync(join(dir, name), "utf8")
        .split("\n")
        .filter((line) => line.toLowerCase().includes(RETIRED_VENDOR))
        .filter((line) => !/^\s*(#|--remove-env-vars=)/.test(line))
        .map((line) => `${name}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
