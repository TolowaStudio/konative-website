/**
 * Written referral terms gate — agent of record and split reference required (K-E6).
 */

import {
  CHANNEL_PARTNER_TERMS_VERSION,
  type AgentOfRecord,
  type ReferralTermsDecision,
  type ReferralTermsRecord,
} from "@/lib/channelPartner/types";

const VALID_AOR = new Set<AgentOfRecord>(["konative", "partner", "joint"]);

export function evaluateReferralTerms(terms: ReferralTermsRecord): ReferralTermsDecision {
  const failures: string[] = [];

  if (!(terms.dealKey ?? "").trim()) failures.push("missing-deal-key");
  if (!(terms.partnerKey ?? "").trim()) failures.push("missing-partner-key");

  const aor = (terms.agentOfRecord ?? "").trim() as AgentOfRecord | "";
  if (!aor || !VALID_AOR.has(aor as AgentOfRecord)) failures.push("agent-of-record-not-set");

  if (!terms.splitTermsRecorded) failures.push("split-terms-not-recorded");
  if (!(terms.splitAgreementRef ?? "").trim()) failures.push("missing-split-agreement-ref");
  if (!terms.countersigned) failures.push("agreement-not-countersigned");
  if (!(terms.recordedAt ?? "").trim()) failures.push("missing-recorded-at");

  if (failures.length > 0) return { ok: false, failures };
  return { ok: true };
}

export function referralTermsDocVersion(): string {
  return CHANNEL_PARTNER_TERMS_VERSION;
}