# K-E6 — Channel partner referral terms

**Version:** `k-e6-2026-12-04` (must match `CHANNEL_PARTNER_TERMS_VERSION` in code)

Written referral terms define **who is agent of record** on carrier orders and how **residual economics are split** between Konative and the referring channel partner. Exact percentages and deal economics live only in signed agreements and the private Notion / credential store — never in this public repo (G4).

## When terms are required

Before Konative registers an opportunity in the TSD partner tool (Pathfinder) or shares non-public supplier intelligence with a channel partner:

1. **Agent of record** is named in writing (who signs the carrier order / holds the Pathfinder registration).
2. **Split terms** are recorded in writing (reference id points at the private agreement; no rates in tickets or git).
3. For the pilot partner **FiberUnity**, written **client naming permission** is on file before any case study or public mention (G10).

## Agent of record (pick one per deal)

| Value | Meaning |
|-------|---------|
| `konative` | Tolowa Pacific LLC / Konative holds Pathfinder registration and carrier AOR. |
| `partner` | Named channel partner holds registration; Konative participates under a written sub-agent / referral agreement. |
| `joint` | Co-registration or explicit split registration documented in the agreement. |

Ambiguous or verbal-only arrangements **block** automated deal-engine steps until `evaluateReferralTerms` passes.

## Split terms (written, not in repo)

Record in Twenty / private agreement store:

- Agreement reference id (e.g. Notion page id or signed PDF hash).
- Effective date and countersignature flag.
- Whether residuals attach to Konative’s book, partner’s book, or a defined split — **wording only**, no percentages here.

## FiberUnity pilot (G10)

FiberUnity is the **first** channel partner in the registry. Before treating the relationship as production-ready:

- `writtenPermissionOnFile` — client may be named in external materials.
- `agentOfRecordSettled` — AOR choice documented for the FiberUnity-sourced pipeline.
- `splitTermsRecorded` — private agreement reference on file.

Until all three are true, desk workflow stays **human-only** (no unattended partner-facing send).

## Held until K-14

Automated partner notifications or registration webhooks stay off until Konative **K-14** clears and Jake enables the channel flag (G1). Humans run Pathfinder checks and referrals manually until then.