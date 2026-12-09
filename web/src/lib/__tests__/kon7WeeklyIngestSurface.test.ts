import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../../../..");
const ingestWeekly = readFileSync(path.join(repoRoot, ".github/workflows/ingest-weekly.yml"), "utf8");
const leftoverCompute = readFileSync(path.join(repoRoot, "docs/konative-leftover-compute.md"), "utf8");
const canadaReadme = readFileSync(path.join(repoRoot, "web/data/canada-dc/README.md"), "utf8");
const kon7Audit = readFileSync(
  path.join(repoRoot, "docs/operations/kon-7-weekly-ingest-audit.md"),
  "utf8",
);

describe("KON-7 — single weekly ingest scheduler surface", () => {
  it("keeps ingest-weekly.yml off the cron schedule (GHA must not compete with Cloud Scheduler)", () => {
    expect(ingestWeekly).not.toMatch(/^\s*schedule:/m);
    expect(ingestWeekly).toContain("workflow_dispatch");
    expect(ingestWeekly).toContain("exit 1");
  });

  it("names GCP Cloud Scheduler as the only weekly ingest automation in repo docs", () => {
    for (const doc of [leftoverCompute, canadaReadme, kon7Audit]) {
      expect(doc).toContain("konative-ingest-canada-queue");
      expect(doc).toContain("konative-ingest-ieso");
      expect(doc).toMatch(/Cloud Scheduler/i);
    }
    expect(canadaReadme).toContain("web/scripts/scheduler/");
  });

  it("records KON-7 evidence that GHA weekly ingest is not firing", () => {
    expect(kon7Audit).toContain("2026-08-24");
    expect(kon7Audit).toMatch(/not a live scheduler|enabled and firing\?/i);
  });
});