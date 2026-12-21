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

/** ISO-8601 calendar dates and date-times (UTC `Z` or explicit offset). */
const ISO_8601_CAPTURED_AT =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/;

function isValidIso8601Timestamp(s: string): boolean {
  const trimmed = s.trim();
  if (!trimmed || !ISO_8601_CAPTURED_AT.test(trimmed)) return false;
  return Number.isFinite(Date.parse(trimmed));
}

/** G4: commission / deal economics are banned in every field, no exceptions. */
const FORBIDDEN_ALWAYS_PATTERN = /commission|on-net at this address is guaranteed/i;

/** G3: carrier brands are allowed only in NDA-gated fields, and never in automated delivery. */
const CARRIER_NAME_PATTERN =
  /\b(verizon|at&t|lumen|t-mobile|comcast|centurylink|zayo|cogent|ziply|spectrum|cox|frontier|crown castle|lightpath|windstream|brightspeed|uniti|segra|everstream|fiberlight|astound)\b/i;

function bodyViolatesAlwaysRules(body: string): boolean {
  return FORBIDDEN_ALWAYS_PATTERN.test(body);
}

function bodyNamesCarrier(body: string): boolean {
  return CARRIER_NAME_PATTERN.test(body);
}

/**
 * True when any field names a carrier. There is no NDA state on a draft, so automated
 * delivery must treat this as a block (see `decideSnapshotDelivery`).
 */
export function draftNamesCarriers(draft: SnapshotDraft): boolean {
  return draft.fields.some((f) => bodyNamesCarrier(f.body));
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
  if (bodyViolatesAlwaysRules(value.body)) {
    failures.push(`forbidden-claim:${value.fieldId}`);
  }
  if (!def.mayExposeCarrierNames && bodyNamesCarrier(value.body)) {
    failures.push(`forbidden-carrier-claim:${value.fieldId}`);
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

  const templateIds = new Set(template.map((def) => def.fieldId));

  if (byId.size !== draft.fields.length) {
    failures.push("duplicate-field-id");
  }

  for (const extra of draft.fields) {
    if (!templateIds.has(extra.fieldId)) {
      failures.push(`unknown-field:${extra.fieldId}`);
    }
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