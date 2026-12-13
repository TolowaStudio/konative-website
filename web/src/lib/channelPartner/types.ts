/**
 * K-E6 (KON-36): Channel partner program — shared types.
 * No commission rates or deal economics in code (G4). Held until K-14 for automation (G1).
 */

export type AgentOfRecord = "konative" | "partner" | "joint";

/** Human-confirmed Pathfinder channel-conflict outcome. */
export type PathfinderConflictStatus =
  | "open"
  | "registered_konative"
  | "registered_other_partner"
  | "unknown";

export interface ReferralTermsRecord {
  /** Organization or deal key — not a public client name until G10 permission. */
  dealKey: string;
  partnerKey: string;
  agentOfRecord: AgentOfRecord | "";
  /** Private agreement reference (Notion id, contract id) — never a rate. */
  splitAgreementRef: string;
  splitTermsRecorded: boolean;
  countersigned: boolean;
  recordedAt: string;
}

export interface PathfinderCheckRecord {
  accountLabel: string;
  conflictStatus: PathfinderConflictStatus;
  checkedAt: string;
  pathfinderOpportunityId?: string;
  checkedBy?: string;
}

export interface ChannelPartnerRegistryEntry {
  partnerKey: string;
  /** Internal desk label only — not for public pages until G10 clears. */
  internalLabel: string;
  pilot: boolean;
  requiresWrittenPermission: boolean;
  writtenPermissionOnFile: boolean;
  requiresAgentOfRecordSettled: boolean;
  agentOfRecordSettled: boolean;
  requiresSplitTerms: boolean;
  splitTermsRecorded: boolean;
}

export type ReferralTermsDecision = { ok: true } | { ok: false; failures: string[] };

export type PathfinderCheckDecision = { ok: true } | { ok: false; failures: string[] };

export type PartnerProgramGateDecision = { proceed: true } | { proceed: false; reason: string };

/** Bump when `docs/deal-engine/k-e6-*.md` changes. */
export const CHANNEL_PARTNER_TERMS_VERSION = "k-e6-2026-12-04";

export const PATHFINDER_CHECK_VERSION = "k-e6-2026-12-04";