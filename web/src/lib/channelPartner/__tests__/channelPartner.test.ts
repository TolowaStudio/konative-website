import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

import {
  decideChannelPartnerAutomation,
  evaluateDealRegistrationReady,
  evaluatePathfinderConflict,
  evaluateReferralTerms,
  isPilotPartnerProductionReady,
  CHANNEL_PARTNER_TERMS_VERSION,
  PATHFINDER_CHECK_VERSION,
  type PathfinderCheckRecord,
  type ReferralTermsRecord,
} from "@/lib/channelPartner";

function validTerms(overrides?: Partial<ReferralTermsRecord>): ReferralTermsRecord {
  return {
    dealKey: "deal-2026-fu-001",
    partnerKey: "fiberunity",
    agentOfRecord: "konative",
    splitAgreementRef: "notion-private-ref-example",
    splitTermsRecorded: true,
    countersigned: true,
    recordedAt: "2026-12-04T08:00:00Z",
    ...overrides,
  };
}

function validPathfinder(overrides?: Partial<PathfinderCheckRecord>): PathfinderCheckRecord {
  return {
    accountLabel: "Example Org — Quincy, WA",
    conflictStatus: "open",
    checkedAt: "2026-12-04T08:05:00Z",
    ...overrides,
  };
}

describe("K-E6 referral terms", () => {
  it("requires agent of record and split agreement reference", () => {
    expect(evaluateReferralTerms(validTerms()).ok).toBe(true);
    const bad = evaluateReferralTerms(validTerms({ agentOfRecord: "", splitTermsRecorded: false }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.failures).toContain("agent-of-record-not-set");
      expect(bad.failures).toContain("split-terms-not-recorded");
    }
  });
});

describe("K-E6 Pathfinder channel-conflict check", () => {
  it("blocks when another partner holds registration", () => {
    const r = evaluatePathfinderConflict(
      validPathfinder({ conflictStatus: "registered_other_partner" }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toContain("channel-conflict:registered_other_partner");
  });

  it("passes open accounts when terms are written", () => {
    const r = evaluateDealRegistrationReady({
      terms: validTerms(),
      pathfinder: validPathfinder({ conflictStatus: "open" }),
    });
    expect(r.ok).toBe(true);
  });

  it("requires Pathfinder id when status is registered_konative", () => {
    const r = evaluatePathfinderConflict(
      validPathfinder({ conflictStatus: "registered_konative", pathfinderOpportunityId: "" }),
    );
    expect(r.ok).toBe(false);
  });
});

describe("K-E6 FiberUnity pilot (G10)", () => {
  it("is not production-ready until permission, AOR, and split flags are set", () => {
    expect(isPilotPartnerProductionReady("fiberunity")).toBe(false);
  });
});

describe("K-E6 automation gate (G1, K-14)", () => {
  it("blocks automation when flags are off even with valid paperwork", () => {
    const decision = decideChannelPartnerAutomation(
      {
        partnerKey: "fiberunity",
        terms: validTerms(),
        pathfinder: validPathfinder(),
      },
      { autoRegisterEnabled: false, k14Unblocked: false },
    );
    expect(decision.proceed).toBe(false);
    if (!decision.proceed) expect(decision.reason).toBe("auto-register-disabled");
  });

  it("blocks when held until K-14", () => {
    const decision = decideChannelPartnerAutomation(
      {
        partnerKey: "fiberunity",
        terms: validTerms(),
        pathfinder: validPathfinder(),
      },
      { autoRegisterEnabled: true, k14Unblocked: false },
    );
    expect(decision.proceed).toBe(false);
    if (!decision.proceed) expect(decision.reason).toBe("held-until-k-14");
  });

  it("blocks FiberUnity when flags are on but G10 is not settled", () => {
    const decision = decideChannelPartnerAutomation(
      {
        partnerKey: "fiberunity",
        terms: validTerms(),
        pathfinder: validPathfinder(),
      },
      { autoRegisterEnabled: true, k14Unblocked: true },
    );
    expect(decision.proceed).toBe(false);
    if (!decision.proceed) expect(decision.reason).toBe("fiberunity-g10-not-settled");
  });

  it("blocks unknown partners not in the registry when flags are on (G10 fail-closed)", () => {
    const decision = decideChannelPartnerAutomation(
      {
        partnerKey: "acme-fiber",
        terms: validTerms({ partnerKey: "acme-fiber" }),
        pathfinder: validPathfinder(),
      },
      { autoRegisterEnabled: true, k14Unblocked: true },
    );
    expect(decision.proceed).toBe(false);
    if (!decision.proceed) expect(decision.reason).toBe("partner-g10-not-settled");
  });
});

describe("K-E6 deal-engine docs (G4)", () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

  it("keeps version stamps aligned with code", () => {
    const termsDoc = readFileSync(
      resolve(repoRoot, "docs/deal-engine/k-e6-channel-partner-referral-terms.md"),
      "utf8",
    );
    expect(termsDoc).toContain(CHANNEL_PARTNER_TERMS_VERSION);
    const pfDoc = readFileSync(
      resolve(repoRoot, "docs/deal-engine/k-e6-avant-pathfinder-check.md"),
      "utf8",
    );
    expect(pfDoc).toContain(PATHFINDER_CHECK_VERSION);
  });

  it("does not publish commission rates in K-E6 docs", () => {
    const paths = [
      "docs/deal-engine/k-e6-channel-partner-referral-terms.md",
      "docs/deal-engine/k-e6-avant-pathfinder-check.md",
    ];
    for (const rel of paths) {
      const body = readFileSync(resolve(repoRoot, rel), "utf8");
      expect(body, rel).not.toMatch(/\d+\s*%/);
      expect(body, rel).not.toMatch(/\bSPIFF\b/i);
    }
  });
});