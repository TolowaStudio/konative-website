import { fieldDefById, getFieldTemplate } from "@/lib/snapshotDesk/fieldTemplate";
import {
  SNAPSHOT_ACCURACY_BAR_VERSION,
  type SnapshotDraft,
  type SnapshotFieldValue,
} from "@/lib/snapshotDesk/types";

export interface AccuracyBarResult {
  ok: boolean;
  version: string;
  failures: string[];
}

function isNonEmpty(s: string | undefined): boolean {
  return Boolean((s ?? "").trim());
}

function isValidIso8601Timestamp(s: string): boolean {
  const trimmed = s.trim();
  if (!trimmed) return false;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed);
}

function validateFieldValue(
  variant: SnapshotDraft["variant"],
  value: SnapshotFieldValue,
): string[] {
  const failures: string[] = [];
  const def = fieldDefById(variant, value.fieldId);
  if (!def) {
    failures.push(`unknown-field:${value.fieldId}`);
    return failures;
  }
  if (value.dataSource !== def.dataSource) {
    failures.push(`data-source-mismatch:${value.fieldId}`);
  }
  if (!isNonEmpty(value.body)) {
    failures.push(`empty-body:${value.fieldId}`);
    return failures;
  }
  if (!isNonEmpty(value.capturedAt)) {
    failures.push(`missing-captured-at:${value.fieldId}`);
  } else if (!isValidIso8601Timestamp(value.capturedAt)) {
    failures.push(`invalid-captured-at:${value.fieldId}`);
  }
  const inferred =
    value.dataSource === "fcc_public_filings" ||
    value.dataSource === "konative_intel_map" ||
    value.dataSource === "public_median_benchmarks";
  if (inferred && !isNonEmpty(value.sourceLink)) {
    failures.push(`missing-source-link:${value.fieldId}`);
  }
  return failures;
}

/**
 * Written accuracy bar (see docs/deal-engine/k-e1-snapshot-desk-accuracy-bar.md).
 * Must pass before any automated snapshot delivery is allowed.
 */
export function evaluateAccuracyBar(draft: SnapshotDraft): AccuracyBarResult {
  const failures: string[] = [];
  const template = getFieldTemplate(draft.variant);
  const byId = new Map(draft.fields.map((f) => [f.fieldId, f]));

  if (!isNonEmpty(draft.siteLabel)) {
    failures.push("missing-site-label");
  }

  for (const def of template) {
    const value = byId.get(def.fieldId);
    if (!value) {
      failures.push(`missing-field:${def.fieldId}`);
      continue;
    }
    failures.push(...validateFieldValue(draft.variant, value));
  }

  const proof = byId.get("non_public_proof");
  if (!proof || !isNonEmpty(proof.body)) {
    failures.push("missing-non-public-proof");
  }

  const mrc = byId.get("indicative_mrc_band");
  if (mrc && isNonEmpty(mrc.body)) {
    const band = mrc.body.toLowerCase();
    if (band.includes("firm quote") || band.includes("guaranteed")) {
      failures.push("mrc-looks-like-firm-quote");
    }
  }

  return {
    ok: failures.length === 0,
    version: SNAPSHOT_ACCURACY_BAR_VERSION,
    failures,
  };
}

export function accuracyBarDocumentPath(): string {
  return "docs/deal-engine/k-e1-snapshot-desk-accuracy-bar.md";
}