import type { SnapshotFieldDef, SnapshotDataSourceKey } from "@/lib/snapshotDesk/types";

const dc: SnapshotFieldDef[] = [
  {
    fieldId: "site_address",
    label: "Site address or parcel",
    dataSource: "client_intake",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "required_services",
    label: "Required services",
    dataSource: "client_intake",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "target_in_service",
    label: "Target in-service date",
    dataSource: "client_intake",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "on_net_read",
    label: "On-net carriers at the address",
    dataSource: "pathfinder_partner_lookup",
    buyerFacingMoney: false,
    mayExposeCarrierNames: true,
  },
  {
    fieldId: "near_net_lateral",
    label: "Near-net carriers and lateral distance",
    dataSource: "konative_lateral_estimator",
    buyerFacingMoney: false,
    mayExposeCarrierNames: true,
  },
  {
    fieldId: "diversity_read",
    label: "Diversity read (carriers and entrances)",
    dataSource: "human_analyst_synthesis",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "indicative_mrc_band",
    label: "Indicative MRC band per service",
    dataSource: "public_median_benchmarks",
    buyerFacingMoney: true,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "lead_time_risk",
    label: "Lead-time risk",
    dataSource: "human_analyst_synthesis",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "non_public_proof",
    label: "Non-public proof fact",
    dataSource: "pathfinder_partner_lookup",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "recommended_next_step",
    label: "Recommended next step",
    dataSource: "human_analyst_synthesis",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
];

const tribal: SnapshotFieldDef[] = [
  {
    fieldId: "site_address",
    label: "Site or facility",
    dataSource: "client_intake",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "renewal_window",
    label: "Renewal window",
    dataSource: "client_intake",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "current_carriers",
    label: "Current carriers (as stated by client)",
    dataSource: "client_intake",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "alternatives_read",
    label: "Alternatives and diversity gap",
    dataSource: "human_analyst_synthesis",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "indicative_mrc_band",
    label: "Indicative MRC band (if shared)",
    dataSource: "public_median_benchmarks",
    buyerFacingMoney: true,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "non_public_proof",
    label: "Non-public proof fact",
    dataSource: "carrier_se_correspondence",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
  {
    fieldId: "recommended_next_step",
    label: "Recommended next step",
    dataSource: "human_analyst_synthesis",
    buyerFacingMoney: false,
    mayExposeCarrierNames: false,
  },
];

export const SNAPSHOT_FIELD_TEMPLATE: Record<"dc_site_brief" | "tribal_continuity", SnapshotFieldDef[]> = {
  dc_site_brief: dc,
  tribal_continuity: tribal,
};

export function getFieldTemplate(variant: "dc_site_brief" | "tribal_continuity"): SnapshotFieldDef[] {
  return SNAPSHOT_FIELD_TEMPLATE[variant];
}

export function fieldDefById(
  variant: "dc_site_brief" | "tribal_continuity",
  fieldId: string,
): SnapshotFieldDef | undefined {
  return getFieldTemplate(variant).find((f) => f.fieldId === fieldId);
}

/** Map every field id → its canonical data source (desk template contract). */
export function namedDataSourcePerField(
  variant: "dc_site_brief" | "tribal_continuity",
): Record<string, SnapshotDataSourceKey> {
  return Object.fromEntries(getFieldTemplate(variant).map((f) => [f.fieldId, f.dataSource]));
}