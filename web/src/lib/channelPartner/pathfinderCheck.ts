/**
 * Avant Pathfinder deal-registration readiness and channel-conflict check (K-E6).
 */

import {
  PATHFINDER_CHECK_VERSION,
  type PathfinderCheckDecision,
  type PathfinderCheckRecord,
  type PathfinderConflictStatus,
} from "@/lib/channelPartner/types";
import { evaluateReferralTerms } from "@/lib/channelPartner/referralTerms";
import type { ReferralTermsRecord } from "@/lib/channelPartner/types";

const BLOCKING_CONFLICT: PathfinderConflictStatus[] = ["registered_other_partner", "unknown"];

export function evaluatePathfinderConflict(check: PathfinderCheckRecord): PathfinderCheckDecision {
  const failures: string[] = [];

  if (!(check.accountLabel ?? "").trim()) failures.push("missing-account-label");
  if (!(check.checkedAt ?? "").trim()) failures.push("missing-checked-at");

  if (BLOCKING_CONFLICT.includes(check.conflictStatus)) {
    failures.push(`channel-conflict:${check.conflictStatus}`);
  }

  if (check.conflictStatus === "registered_konative" && !(check.pathfinderOpportunityId ?? "").trim()) {
    failures.push("missing-pathfinder-opportunity-id");
  }

  if (failures.length > 0) return { ok: false, failures };
  return { ok: true };
}

/** Full registration readiness: terms written + conflict clear + registration id when required. */
export function evaluateDealRegistrationReady(args: {
  terms: ReferralTermsRecord;
  pathfinder: PathfinderCheckRecord;
}): PathfinderCheckDecision {
  const termResult = evaluateReferralTerms(args.terms);
  if (!termResult.ok) {
    return { ok: false, failures: termResult.failures.map((f) => `terms:${f}`) };
  }
  return evaluatePathfinderConflict(args.pathfinder);
}

export function pathfinderCheckDocVersion(): string {
  return PATHFINDER_CHECK_VERSION;
}