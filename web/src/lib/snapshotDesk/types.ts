/**
 * K-E1 (KON-31): One-Site Snapshot / continuity snapshot desk — shared types.
 * Buyer-facing figures stay "budgetary, not a quote" (G3). No auto-delivery
 * until Jake enables the channel flag and K-14 unblocks automated send (G1).
 */

/** Stable registry keys — align with `data_sources.source_key` when ingested (K-D1). */
export type SnapshotDataSourceKey =
  | "client_intake"
  | "fcc_public_filings"
  | "konative_intel_map"
  | "konative_lateral_estimator"
  | "public_median_benchmarks"
  | "pathfinder_partner_lookup"
  | "carrier_se_correspondence"
  | "human_analyst_synthesis";

export interface SnapshotFieldDef {
  fieldId: string;
  label: string;
  /** Named data source for this slot (acceptance: one source per field). */
  dataSource: SnapshotDataSourceKey;
  /** When true, rendered output must carry the budgetary disclaimer (G3). */
  buyerFacingMoney: boolean;
  /** Internal-only until NDA workflow (venture analysis §4). */
  mayExposeCarrierNames: boolean;
}

export interface SnapshotFieldValue {
  fieldId: string;
  /** Must match the field template's `dataSource` when populated. */
  dataSource: SnapshotDataSourceKey;
  body: string;
  /** ISO-8601 when the fact was captured; required for non-empty values. */
  capturedAt: string;
  /** Link or citation for scraped/inferred facts (G8). */
  sourceLink?: string;
}

export interface SnapshotDraft {
  variant: "dc_site_brief" | "tribal_continuity";
  siteLabel: string;
  fields: SnapshotFieldValue[];
  humanApprovedBy?: string;
  humanApprovedAt?: string;
}

export interface RenderedSnapshotDesk {
  title: string;
  markdown: string;
  text: string;
}

export type SnapshotDeliveryDecision = { deliver: true } | { deliver: false; reason: string };

export const BUDGETARY_DISCLAIMER =
  "Budgetary, not a quote — indicative ranges from public or median benchmarks only; not a firm price or carrier commitment.";

/** Bump when `docs/deal-engine/k-e1-snapshot-desk-accuracy-bar.md` changes. */
export const SNAPSHOT_ACCURACY_BAR_VERSION = "k-e1-2026-12-03";