/**
 * K-E1 delivery gate: human-approved until Jake enables auto-deliver; held until K-14.
 */

import { draftNamesCarriers, evaluateAccuracyBar } from "@/lib/snapshotDesk/accuracyBar";
import { fieldDefById } from "@/lib/snapshotDesk/fieldTemplate";
import { SNAPSHOT_ACCURACY_BAR_VERSION, type SnapshotDraft, type SnapshotDeliveryDecision } from "@/lib/snapshotDesk/types";

export function isSnapshotAutoDeliverEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SNAPSHOT_DESK_AUTO_DELIVER_ENABLED ?? "").trim().toLowerCase() === "true";
}

/** K-14 must ship before automated snapshot send/delivery (ticket hold). */
export function isSnapshotK14Unblocked(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SNAPSHOT_DESK_K14_UNBLOCKED ?? "").trim().toLowerCase() === "true";
}

export interface DecideSnapshotDeliveryDeps {
  autoDeliverEnabled: boolean;
  k14Unblocked: boolean;
  accuracyBarVersion: string;
}

function defaultDeps(env: NodeJS.ProcessEnv): DecideSnapshotDeliveryDeps {
  return {
    autoDeliverEnabled: isSnapshotAutoDeliverEnabled(env),
    k14Unblocked: isSnapshotK14Unblocked(env),
    accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
  };
}

function draftHasNdaGatedContent(draft: SnapshotDraft): boolean {
  return draft.fields.some(
    (f) => Boolean(f.body.trim()) && fieldDefById(draft.variant, f.fieldId)?.mayExposeCarrierNames === true,
  );
}

function hasHumanApproval(draft: SnapshotDraft): boolean {
  return Boolean((draft.humanApprovedBy ?? "").trim() && (draft.humanApprovedAt ?? "").trim());
}

/**
 * Whether an automated delivery step may run. Manual export/render is always allowed
 * outside this gate; this only guards auto-send / unattended delivery paths.
 */
export function decideSnapshotDelivery(
  draft: SnapshotDraft,
  deps: DecideSnapshotDeliveryDeps,
): SnapshotDeliveryDecision {
  if (!deps.autoDeliverEnabled) {
    return { deliver: false, reason: "auto-deliver-disabled" };
  }
  if (!deps.k14Unblocked) {
    return { deliver: false, reason: "held-until-k-14" };
  }
  if (!hasHumanApproval(draft)) {
    return { deliver: false, reason: "human-approval-required" };
  }
  const bar = evaluateAccuracyBar(draft);
  if (deps.accuracyBarVersion !== bar.version) {
    return { deliver: false, reason: "accuracy-bar-version-mismatch" };
  }
  if (!bar.ok) {
    return { deliver: false, reason: "accuracy-bar-failed" };
  }
  // G3: no NDA state exists on a draft, so carrier names never go out unattended.
  if (draftNamesCarriers(draft)) {
    return { deliver: false, reason: "carrier-names-require-manual-delivery" };
  }
  // G3: on-net / lateral reads are NDA-gated by the template contract (`mayExposeCarrierNames`),
  // whatever words they use. A brand denylist cannot catch "two on-net paths at entrance A", so any
  // populated NDA-gated field keeps the snapshot on the manual (human-sent) path.
  if (draftHasNdaGatedContent(draft)) {
    return { deliver: false, reason: "nda-gated-fields-require-manual-delivery" };
  }
  return { deliver: true };
}

export async function decideSnapshotDeliveryAsync(
  draft: SnapshotDraft,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SnapshotDeliveryDecision> {
  return decideSnapshotDelivery(draft, defaultDeps(env));
}