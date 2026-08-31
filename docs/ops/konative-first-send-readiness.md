# Konative first-send readiness gates

The 7,650-person CRM, 605 technically eligible contacts, and 164-person
research cohort are **not** a send list. `campaign_ready` stays false until
every gate below is evidenced for the exact recipient.

## Gates

1. Identity — person UUID and company UUID present.
2. Relationship integrity — not on a concatenated company; v2 repair pending counts as unverified.
3. Suppression — Mailgun or equivalent DNC/suppression evidence.
4. Prior contact — CRM outreach status plus mailbox search.
5. Jurisdiction — named policy decision for the organization.
6. Sender/reply authentication — Konative From and Reply-To, with SPF/DKIM/DMARC evidence.
7. Cost — provider receipt for the exact batch.
8. Copy approval — Jeramey approves the exact subject and body.
9. Exact-recipient approval — Jeramey names the person IDs. Cohort size is not approval.

Inherited audit blockers remain open until separately cleared: campaign segment,
current public-role evidence, evidence freshness, personalization review, and
human approval.

## Run against the asserted audit (private)

```bash
node scripts/konative-first-send-readiness.mjs \
  --candidates /Users/jerameyjames/.local/state/motion/konative-audits/2026-08-31-resumed-asserted/candidate-manifest-605.csv \
  --queued /Users/jerameyjames/.local/state/motion/konative-audits/2026-08-31-resumed-asserted/queued-exclusions-21.csv \
  --output-dir /absolute/private/output/path
```

Expected current result: `campaign_ready: 0`.

## Test

```bash
node --test scripts/test-konative-first-send-readiness.mjs
```
