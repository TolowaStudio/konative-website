/**
 * Channel partner registry — FiberUnity first (G10). Flags are updated in code when
 * human-owned permissions and agreements land in private systems; no client names on public surfaces.
 */

import type { ChannelPartnerRegistryEntry } from "@/lib/channelPartner/types";

export const CHANNEL_PARTNER_REGISTRY: Record<string, ChannelPartnerRegistryEntry> = {
  fiberunity: {
    partnerKey: "fiberunity",
    internalLabel: "FiberUnity pilot",
    pilot: true,
    requiresWrittenPermission: true,
    writtenPermissionOnFile: false,
    requiresAgentOfRecordSettled: true,
    agentOfRecordSettled: false,
    requiresSplitTerms: true,
    splitTermsRecorded: false,
  },
};

export function getChannelPartner(partnerKey: string): ChannelPartnerRegistryEntry | undefined {
  const key = partnerKey.trim().toLowerCase();
  return CHANNEL_PARTNER_REGISTRY[key];
}

/** G10: pilot partner may be named in ops output only when permission + AOR + split are settled. */
export function isPilotPartnerProductionReady(partnerKey: string): boolean {
  const entry = getChannelPartner(partnerKey);
  if (!entry || !entry.pilot) return false;
  if (entry.requiresWrittenPermission && !entry.writtenPermissionOnFile) return false;
  if (entry.requiresAgentOfRecordSettled && !entry.agentOfRecordSettled) return false;
  if (entry.requiresSplitTerms && !entry.splitTermsRecorded) return false;
  return true;
}