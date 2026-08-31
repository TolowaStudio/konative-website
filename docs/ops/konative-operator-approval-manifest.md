# Operator approval manifest — Konative revenue-adoption prep

**Prepared:** 2026-08-31
**Worker:** Cursor, isolated branch `cursor/konative-revenue-adoption-prep-20260831`
**Authority consumed:** Tier 0 research and Tier 1 reversible local preparation only
**Human approver for any later write:** Jeramey James

This file is the exact checklist a later approval must name. Checking a box in
chat is not approval. Copy the item text into an explicit approval.

## A. Twenty relationship repair (blocked)

An approval must name all of the following or the runner stays `NO_WRITE`:

- [ ] Create company: Confederated Tribes and Bands of the Yakama Nation (`yakama.com`, candidate `org_v1_2c8412a641dfa2ba6c1c03ce`)
- [ ] Create company: Yakama Nation Networks (`ynnetworks.com`, candidate `org_v1_dd82e59dc57a2bb76a83d4d4`)
- [ ] Create company: Lummi Tribe of the Lummi Reservation (`lummi-nsn.gov`, candidate `org_v1_6f0ae5841c9c5ae185c025a3`)
- [ ] Create company: Lummi Nation Connect (`lumminationconnect.com`, candidate `org_v1_c2977a70d9cc57ce007bd17b`)
- [ ] Normalize reused UUID `9f20a81b-14d6-4779-b815-2c52e0e35654` (Southern Ute)
- [ ] Normalize reused UUID `851d85bc-6edc-408f-bdc6-5e05042c8885` (Spirit Lake)
- [ ] Normalize reused UUID `754f21a9-51af-4ed7-ba77-2db5d216a124` (CSKT)
- [ ] Normalize reused UUID `75b90d52-ea3f-4e01-9c33-647f13182e5f` (Chippewa Cree)
- [ ] Normalize reused UUID `644ed985-9ed2-4ecd-af7b-899eb35dcfe2` (Chitimacha)
- [ ] Normalize reused UUID `3ba52338-a356-4df8-ad97-992cc98fc992` (Shoalwater Bay)
- [ ] Normalize reused UUID `20208bbb-8092-47c7-8a6d-554d6612b442` (Shoshone-Bannock)
- [ ] Reassign all 27 person IDs listed in `config/konative-company-repair-v2.json`
- [ ] Quarantine five merged companies; do not delete them
- [ ] Quarantine zero-person duplicates only after their UUIDs are evidenced (currently unpublished)
- [ ] Write rollback inverse mapping before the first reassignment
- [ ] Post-write full 7,650-person audit: 605 eligible, 21 queued, 0 campaign-ready, reviewed cohort delta
- [ ] No send, no campaign-state change, no suppression clear

## B. First send (blocked)

- [ ] Authenticate sender mailbox
- [ ] Authenticate reply mailbox
- [ ] Produce suppression evidence
- [ ] Complete prior-contact check for named recipients
- [ ] Record jurisdiction policy decision
- [ ] Produce cost receipt for the exact two-message batch
- [ ] Approve copy variant A (Brodie Ford) or explicitly revise
- [ ] Approve copy variant B (Jarett Leblang) or explicitly revise
- [ ] Approve exact recipient IDs (not “the 164”)
- [ ] Confirm `campaign_ready` for those IDs is true in the readiness reporter

Until B is complete, first-batch drafts remain unsent.

## C. Explicitly not requested by this package

CRM write, outreach send, GitHub push/merge, deployment, DNS, spending, secret
output, vendor enrollment, public publication.
