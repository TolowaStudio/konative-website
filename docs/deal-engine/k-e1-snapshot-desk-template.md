# K-E1 — Snapshot desk template

Operational template for **One-Site Snapshot** / **Continuity Snapshot** desk work (deal engine v2). Machine-readable field definitions live in `web/src/lib/snapshotDesk/fieldTemplate.ts`.

## Variants

| Variant | Offer name on site | Use when |
|---------|-------------------|----------|
| `dc_site_brief` | One-Page Site Brief | Mid-build DC / enterprise site connectivity |
| `tribal_continuity` | Continuity Snapshot | Renewal continuity, failover gaps |

## DC site brief — fields and sources

| Field | Label | Data source |
|-------|--------|-------------|
| `site_address` | Site address or parcel | `client_intake` |
| `required_services` | Required services | `client_intake` |
| `target_in_service` | Target in-service date | `client_intake` |
| `on_net_read` | On-net carriers at the address | `pathfinder_partner_lookup` |
| `near_net_lateral` | Near-net carriers and lateral distance | `konative_lateral_estimator` |
| `diversity_read` | Diversity read | `human_analyst_synthesis` |
| `indicative_mrc_band` | Indicative MRC band | `public_median_benchmarks` |
| `lead_time_risk` | Lead-time risk | `human_analyst_synthesis` |
| `non_public_proof` | Non-public proof fact | `pathfinder_partner_lookup` |
| `recommended_next_step` | Recommended next step | `human_analyst_synthesis` |

## Tribal continuity — fields and sources

| Field | Label | Data source |
|-------|--------|-------------|
| `site_address` | Site or facility | `client_intake` |
| `renewal_window` | Renewal window | `client_intake` |
| `current_carriers` | Current carriers (client-stated) | `client_intake` |
| `alternatives_read` | Alternatives and diversity gap | `human_analyst_synthesis` |
| `indicative_mrc_band` | Indicative MRC band (if shared) | `public_median_benchmarks` |
| `non_public_proof` | Non-public proof fact | `carrier_se_correspondence` |
| `recommended_next_step` | Recommended next step | `human_analyst_synthesis` |

## Desk workflow

1. Intake → populate draft (`SnapshotDraft` in code).
2. Run accuracy bar (`evaluateAccuracyBar`) — fix failures before customer-facing export.
3. Render markdown (`renderSnapshotDesk`) for human edit.
4. Record human approval on the draft.
5. **Do not** call automated delivery until [accuracy bar](./k-e1-snapshot-desk-accuracy-bar.md) and env gates pass (held until K-14).