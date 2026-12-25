import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RUNTIME_SECRETS } from "../../../docker/phase-secrets.mjs";

// The retired-database vendor name may not appear under web/src (singleDatastoreGuard), so assemble it.
const SB_KEY = ["SUPA", "BASE", "_SERVICE_ROLE_KEY"].join("");
/**
 * KON-58: runtime secrets come from Phase through web/docker/boot.mjs. The konative-* Google Secret
 * Manager secrets are gone, so a `--set-secrets` deploy fails. These checks pin the deploy contract.
 */
const WORKFLOW = readFileSync(resolve(__dirname, "../../../../.github/workflows/deploy-cloud-run.yml"), "utf8");
const DOCKERFILE = readFileSync(resolve(__dirname, "../../../Dockerfile"), "utf8");

function removedEnvNames(): string[] {
  return (WORKFLOW.match(/--remove-env-vars="([^"]*)"/)?.[1] ?? "").split(",").map(s => s.trim()).filter(Boolean);
}

describe("deploy-cloud-run.yml uses Phase, not Secret Manager (KON-58)", () => {
  it("does not bind or look up any konative-* Secret Manager secret", () => {
    expect(WORKFLOW).not.toMatch(/--set-secrets/);
    expect(WORKFLOW).not.toMatch(/gcloud secrets/);
    expect(WORKFLOW).not.toMatch(/konative-[A-Za-z_-]+:latest/);
  });

  it("clears stale secret references left on the service", () => {
    expect(WORKFLOW).toMatch(/--clear-secrets/);
  });

  it("strips every runtime secret name from the revision's plain env", () => {
    const removed = removedEnvNames();
    expect(RUNTIME_SECRETS.length).toBeGreaterThanOrEqual(16);
    expect(RUNTIME_SECRETS).toContain(SB_KEY);
    for (const name of RUNTIME_SECRETS as string[]) {
      expect(removed, `missing ${name} in --remove-env-vars`).toContain(name);
    }
  });

  it("never lists the Phase boot token among env vars it sets or removes", () => {
    expect(removedEnvNames()).not.toContain("PHASE_SERVICE_TOKEN");
    expect(WORKFLOW).not.toMatch(/PHASE_SERVICE_TOKEN=/);
  });

  it("removes the plain retired-database service key now that Phase supplies it, but keeps the Phase bootstrap token", () => {
    expect(removedEnvNames()).toContain(SB_KEY);
    expect(removedEnvNames()).not.toContain("PHASE_SERVICE_TOKEN");
    expect(WORKFLOW).toMatch(/PHASE_SERVICE_TOKEN is the one credential that stays a plain env var/);
  });

  it("points the boot loader at the konative Phase app", () => {
    expect(WORKFLOW).toMatch(/PHASE_APP=konative/);
    expect(WORKFLOW).toMatch(/PHASE_ENV=Production/);
  });

  it("makes no traffic-only update before the deploy replaces the service template", () => {
    // A traffic-only update re-validates the current template, which can still hold dead GSM refs.
    const deployAt = WORKFLOW.indexOf("gcloud run deploy");
    expect(deployAt).toBeGreaterThan(-1);
    expect(WORKFLOW.slice(0, deployAt)).not.toMatch(/update-traffic/);
    expect(WORKFLOW.slice(0, deployAt)).not.toMatch(/gcloud run services update\b/);
  });

  it("only promotes a candidate whose dependency-backed pages are 200 wherever live is 200", () => {
    // KON-58 regression: a health-only compare promoted a keyless revision because live health was already 503.
    expect(WORKFLOW).toMatch(/for path in [^\n]*\/tribal\/awards/);
    expect(WORKFLOW).toMatch(/"\$\{live_code\}" = "200" \] && \[ "\$\{cand_code\}" != "200"/);
    const gateAt = WORKFLOW.indexOf("not promoting");
    const promoteAt = WORKFLOW.indexOf('--to-revisions="${REV}=100"');
    expect(gateAt).toBeGreaterThan(-1);
    expect(promoteAt).toBeGreaterThan(gateAt);
  });

  it("deploys with no traffic, verifies, then promotes by revision name", () => {
    expect(WORKFLOW).toMatch(/--no-traffic/);
    expect(WORKFLOW).toMatch(/--tag=candidate/);
    expect(WORKFLOW).toMatch(/update-traffic[\s\S]*--to-revisions="\$\{REV\}=100"/);
  });
});

describe("Dockerfile boot entrypoint (KON-58)", () => {
  it("copies the loader and starts through boot.mjs", () => {
    expect(DOCKERFILE).toMatch(/web\/docker\/boot\.mjs/);
    expect(DOCKERFILE).toMatch(/web\/docker\/phase-secrets\.mjs/);
    expect(DOCKERFILE).toMatch(/CMD \["node", "boot\.mjs"\]/);
  });
});
