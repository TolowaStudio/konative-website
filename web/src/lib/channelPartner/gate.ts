/**
 * Channel partner automation gate — Jake per channel (G1); held until K-14.
 */

import { evaluateDealRegistrationReady } from "@/lib/channelPartner/pathfinderCheck";
import { isPilotPartnerProductionReady } from "@/lib/channelPartner/partners";
import type { PartnerProgramGateDecision, PathfinderCheckRecord, ReferralTermsRecord } from "@/lib/channelPartner/types";

export function isChannelPartnerAutoRegisterEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.CHANNEL_PARTNER_AUTO_REGISTER_ENABLED ?? "").trim().toLowerCase() === "true";
}

export function isChannelPartnerK14Unblocked(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.CHANNEL_PARTNER_K14_UNBLOCKED ?? "").trim().toLowerCase() === "true";
}

export interface DecideChannelPartnerAutomationDeps {
  autoRegisterEnabled: boolean;
  k14Unblocked: boolean;
}

function defaultDeps(env: NodeJS.ProcessEnv): DecideChannelPartnerAutomationDeps {
  return {
    autoRegisterEnabled: isChannelPartnerAutoRegisterEnabled(env),
    k14Unblocked: isChannelPartnerK14Unblocked(env),
  };
}

export function decideChannelPartnerAutomation(
  args: {
    partnerKey: string;
    terms: ReferralTermsRecord;
    pathfinder: PathfinderCheckRecord;
  },
  deps: DecideChannelPartnerAutomationDeps,
): PartnerProgramGateDecision {
  if (!deps.autoRegisterEnabled) return { proceed: false, reason: "auto-register-disabled" };
  if (!deps.k14Unblocked) return { proceed: false, reason: "held-until-k-14" };

  const entryReady = isPilotPartnerProductionReady(args.partnerKey);
  if (!entryReady) {
    const partner = args.partnerKey.trim().toLowerCase();
    if (partner === "fiberunity") {
      return { proceed: false, reason: "fiberunity-g10-not-settled" };
    }
    return { proceed: false, reason: "partner-g10-not-settled" };
  }

  const registration = evaluateDealRegistrationReady({ terms: args.terms, pathfinder: args.pathfinder });
  if (!registration.ok) return { proceed: false, reason: "registration-check-failed" };

  return { proceed: true };
}

export async function decideChannelPartnerAutomationAsync(
  args: {
    partnerKey: string;
    terms: ReferralTermsRecord;
    pathfinder: PathfinderCheckRecord;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<PartnerProgramGateDecision> {
  return decideChannelPartnerAutomation(args, defaultDeps(env));
}