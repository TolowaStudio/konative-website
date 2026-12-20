# KON-10 — meeting and inbound path acceptance

**Paths**

| Surface | Site | Automation |
|--------|------|------------|
| Contact / scope / tribal forms | `POST /api/contact` (and sibling submit routes) | Sanity → Brevo (`BREVO_TO`, typically deals@) → n8n `konative-intake` → Twenty opportunity **NEW** |
| Cal.com booking | `POST /api/cal/webhook` on `BOOKING_CREATED` | Same n8n envelope (`schemaType: calBooking`) → Twenty opportunity **MEETING** + Brevo alert |

**Source:** every envelope includes `source: "konative.com"`, and the Twenty opportunity `signalSource` is set to `konative.com`.

## Preconditions (production)

1. Cloud Run: `BREVO_*`, `TWENTY_INTAKE_WEBHOOK_*`, `CRM_WEBHOOK_REQUIRED=true` (see `deploy-cloud-run.yml`).
2. n8n: import `docs/operations/n8n/konative-twenty-intake.workflow.json` (v2 / KON-10), activate, matching `KONATIVE_INTAKE_TOKEN`.
3. Cal: GCP secret `konative-cal-webhook-secret`, redeploy so `CAL_WEBHOOK_SECRET` binds; Cal.com subscriber → `https://konative.com/api/cal/webhook`, trigger Booking created. Set `CAL_WEBHOOK_EVENT_SLUGS=15min` if the account webhook is not event-scoped.
4. Unconfigured Cal webhook returns **503** (fail-closed).

## TEST-only smoke (no prospect contact)

Use a clearly synthetic identity (`KON-10 TEST`, email `+kon10test` or `@tolowa.studio`), delete Sanity / Twenty / inbox artifacts after.

### Form

```bash
curl -sS -X POST "https://konative.com/api/contact" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "KON-10 TEST",
    "email": "kon10-test+agent@tolowa.studio",
    "organization": "KON-10 TEST — delete after review",
    "message": "KON-10 intake smoke. Tagged TEST.",
    "projectType": "general",
    "utm_source": "konative.com",
    "utm_medium": "site",
    "utm_campaign": "kon10-smoke"
  }'
```

Expect `{"success":true,"id":"<sanity-id>"}`. Verify: Brevo to deals@, Twenty opportunity stage **NEW**, n8n execution 200.

### Cal booking

Book `jeramey-james/15min` with the same TEST identity (or POST a signed `BOOKING_CREATED` to `/api/cal/webhook` using the shared secret). Expect Twenty opportunity stage **MEETING** and one Brevo alert.

## Regression (repo)

```bash
# executes the n8n Code nodes against sample envelopes (stage, lane, source, attribution)
node --test scripts/test-konative-intake-workflow-contract.mjs   # also runs in CI (Repo script tests)
cd web && npm test -- --run calBooking "src/app/(frontend)/api/cal/webhook"
```

See also [reply handling](reply-handling.md).
