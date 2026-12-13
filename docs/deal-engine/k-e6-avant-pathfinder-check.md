# K-E6 — Avant Pathfinder deal registration and channel-conflict check

**Version:** `k-e6-2026-12-04` (must match `PATHFINDER_CHECK_VERSION` in code)

Every qualified opportunity that will move to firm quotes must be **registered in Pathfinder** under the correct agent of record **after** a channel-conflict check. This doc is the human runbook; `evaluatePathfinderCheck` in code is the machine checklist operators and automation share.

## Channel-conflict check (do this first)

Ask the channel manager / SE (see `docs/gtm-campaigns/konative-2026-11/warm-intros.md`):

1. Is this account **already registered** to another Avant partner in Pathfinder?
2. If yes: **stop** — record `registered_other_partner`, do not quote around the registration.
3. If open: confirm Konative (or the written AOR partner) may register before quoting.

Record:

- `accountLabel` — organization and site geography (no cold scraped contacts in the form — G2).
- `conflictStatus` — `open` | `registered_konative` | `registered_other_partner` | `unknown`.
- `checkedAt` — ISO-8601 when a human confirmed with Avant.
- Optional `pathfinderOpportunityId` once created.

`unknown` **blocks** unattended progression until a human sets a definitive status.

## Deal registration discipline

After conflict check passes:

1. Referral terms must pass `evaluateReferralTerms` (agent of record + split reference).
2. Create Pathfinder registration aligned with the written AOR.
3. Store the Pathfinder id on the Twenty opportunity.

## Public and unattended mail (G3)

Pathfinder lookups may contain carrier names and on-net data — **internal only**. Nothing from this check may flow to public pages, campaigns, or unattended mail without human review and NDA posture (venture analysis §4).

## Automation gates (G1, K-14)

`CHANNEL_PARTNER_AUTO_REGISTER_ENABLED` defaults off. `CHANNEL_PARTNER_K14_UNBLOCKED` stays off until K-14 ships. Both must be `true` before any automated registration step runs.