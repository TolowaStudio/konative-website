# K-E1 — Snapshot desk accuracy bar

**Version:** `k-e1-2026-12-03` (must match `SNAPSHOT_ACCURACY_BAR_VERSION` in code)

This bar must pass before any **automated** snapshot delivery or send path runs. Until Jake enables the channel flag and K-14 unblocks delivery, humans produce and send snapshots manually.

## Required inputs

- One **variant**: `dc_site_brief` (data-center one-page site brief) or `tribal_continuity`.
- **Site label** (address, parcel, or facility name).
- Every field in the variant template populated with:
  - `body` (non-empty),
  - `capturedAt` (ISO-8601),
  - `dataSource` exactly matching the named source in `web/src/lib/snapshotDesk/fieldTemplate.ts`.

## Named data sources (per field)

See the field template module for the authoritative map. Scraped or aggregated public facts (`fcc_public_filings`, `konative_intel_map`, `public_median_benchmarks`) must include a `sourceLink` citation (G8).

## Non-public proof

At least one **non-public proof** fact must be present (`non_public_proof` field): Pathfinder partner lookup, carrier SE correspondence, or equivalent — something a public map alone cannot provide (venture analysis §4).

## Buyer-facing money (G3)

- Indicative MRC bands use **public or median benchmarks only**.
- Wording must not read as a firm quote or guarantee.
- Rendered output must include: **“Budgetary, not a quote”** on every buyer-facing money section and in the document footer.

## Human approval

- `humanApprovedBy` and `humanApprovedAt` are required before any auto-deliver decision returns `deliver: true`.
- Until then, all snapshots are **human-approved only** (desk export/render is fine; unattended send is not).

## Auto-delivery gates (G1, K-14)

1. `SNAPSHOT_DESK_AUTO_DELIVER_ENABLED` must be `true` (Jake per channel).
2. `SNAPSHOT_DESK_K14_UNBLOCKED` must be `true` after Konative K-14 ships.
3. This accuracy bar must evaluate `ok: true` at the current version.

**No carrier names, on-net/lit-building claims, or prices on public pages or in unattended mail** — snapshots go only to the requesting counterparty under human control until the gates above are met.