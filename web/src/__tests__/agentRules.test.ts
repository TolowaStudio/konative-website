import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// SHOP-1373: agents load these files on every run. Pin the live gates, and keep retired systems and stops out.
const repoRoot = join(import.meta.dirname, "../../..");
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");

const claude = read("CLAUDE.md");
const agents = read("AGENTS.md");
const webAgents = read("web/AGENTS.md");
const architecture = read("web/.cursor/rules/architecture.mdc");
const workflow = read("web/.cursor/rules/workflow.mdc");
const all = { claude, agents, webAgents, architecture, workflow };

describe("agent rules (SHOP-1373)", () => {
  it("keeps retired lanes and stops out", () => {
    for (const [name, doc] of Object.entries(all)) {
      expect(doc, name).not.toMatch(/Conductor|Hermes|Linear/);
      expect(doc, name).not.toMatch(/Design\/strategy only|Wait for Claude|ship gate/i);
      expect(doc, name).not.toMatch(/current approved milestone|phased approach/i);
      expect(doc, name).not.toMatch(/Use Payload/i);
    }
    for (const doc of [claude, agents]) expect(doc).toContain("shop-lanes.md");
    expect(architecture).toContain("Use Sanity + Next.js");
  });

  it("keeps the retired Conductor app files out (KON-71)", () => {
    for (const rel of [
      ".conductor/settings.toml",
      "docs/conductor-control-plane.md",
      "scripts/conductor-run.sh",
      "scripts/conductor-setup.sh",
    ]) {
      expect(existsSync(join(repoRoot, rel)), rel).toBe(false);
    }
  });

  it("keeps the human gates and the campaign stop", () => {
    const gates = claude.replace(/\s+/g, " ").match(/\*\*Human gates:\*\*[^.]*\./)?.[0];
    expect(gates).toBe(
      "**Human gates:** pay · send · sign · delete · public copy and pricing · IAM or secret grants · DNS or mail cutovers.",
    );
    expect(claude).toMatch(/no send until Jeramey says/);
    expect(webAgents).toMatch(/no campaign send until Jeramey says/);
  });

  it("states how a PR merges, and what still stops it", () => {
    expect(claude).toMatch(/merge only through `tolowa-merge`, after green CI and independent review/);
    expect(claude).toMatch(/two for sensitive paths/);
    expect(claude).toMatch(/a `hold` label someone put on a PR is still a stop/);
    expect(claude).toMatch(/TOL-4011; it does not cover unmerged code or the human gates/);
  });

  it("keeps the Stash recall step", () => {
    expect(agents).toMatch(/Before substantive work, recall\s+`\/projects\/konative` in Stash/);
    expect(agents).toMatch(/recall `\/tools` before stack, auth, credential/);
  });

  it("names Phase as the runtime secret source, as the deploy workflow does (KON-58)", () => {
    expect(read(".github/workflows/deploy-cloud-run.yml")).toContain("PHASE_APP=konative");
    for (const doc of [claude, webAgents]) {
      expect(doc).toMatch(/Phase \(`konative` app/);
      expect(doc).not.toContain("GCP Secret Manager");
    }
  });
});
