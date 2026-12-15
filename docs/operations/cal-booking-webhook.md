# Cal.com booking → Twenty opportunity + notification (TOL-3556)

**What this adds.** `POST /api/cal/webhook` receives Cal.com `BOOKING_CREATED`,
verifies `X-Cal-Signature-256` (HMAC-SHA256 of the raw body), and:

1. forwards the booking to the existing n8n intake (`TWENTY_INTAKE_WEBHOOK_URL`)
   in the same envelope the contact form uses (`schemaType: "calBooking"`,
   `sanityDocumentId: "cal-<booking uid>"`), so the workflow upserts the person
   and company, creates the opportunity and the follow-up task. The opportunity
   name embeds the booking uid, so a Cal.com retry does not duplicate it;
2. emails `BREVO_TO` (Brevo) with who, what and when.

After KON-10, re-import `konative-twenty-intake.workflow.json` (v2) so
`calBooking` opportunities land in Twenty stage **MEETING** with attribution.
The webhook route itself is unchanged. The route is fail-closed: no
`CAL_WEBHOOK_SECRET` → 503, bad signature → 401, CRM or email failure → 502
(Cal.com retries). Unlike the contact form it treats a missing or failing CRM
webhook as an error regardless of `CRM_WEBHOOK_REQUIRED`, because a webhook
caller has no user to show a retry message to. Non-creation events (cancel,
reschedule, `PING`) are acknowledged and ignored.

## Not done by this PR (needs an owner with Cal.com / Cloud Run access)

1. **Secret.** Create GCP Secret Manager `konative-cal-webhook-secret` in project
   `tolowa-studio` (random 32+ bytes; pipe with `printf`, never `echo`). No manual
   Cloud Run mapping: `deploy-cloud-run.yml` binds it as `CAL_WEBHOOK_SECRET` on every
   deploy once the secret exists (`--set-secrets` replaces the whole list, so a
   hand-made mapping would be dropped by the next deploy). The runtime service
   account already has project-level `secretmanager.secretAccessor`.
2. **Redeploy** (re-run the Konative deploy on `main`) so the binding picks the secret up.
3. **Cal.com subscriber.** Settings → Developer → Webhooks → New: subscriber URL
   `https://konative.com/api/cal/webhook`, trigger **Booking created**, secret =
   the value from step 1. Use "Test webhook" (PING): expect HTTP 200 with
   `{"success":true,"ignored":"trigger PING not handled"}`.
4. **Smoke.** Book one labeled test slot; expect one `calBooking` opportunity and
   task in Twenty and one email to `BREVO_TO`; delete the synthetic records.

## One Cal.com account serves every venture: event-type filter

Only `cal.com/jeramey-james` is a valid booking URL (per-venture slugs 404), so
an account-level webhook also fires for Tolowa Studio bookings. Set Cloud Run env
`CAL_WEBHOOK_EVENT_SLUGS` (comma list of Cal.com event-type slugs, e.g. `15min`,
the one most Konative CTAs link to) and only those event types create Konative
opportunities; others get 200 `{"ignored":"event type ... not in
CAL_WEBHOOK_EVENT_SLUGS"}` with no CRM write and no email. Unset = no filter. The
`/contact` page links the bare account URL, where a visitor can pick any event type,
so decide the list deliberately (and prefer also scoping the Cal.com webhook to those
event types in Cal.com). Which slugs are Konative's is Jeramey's call.

## Also noticed (not changed here)

`docs/operations/n8n/runtime-notes.md` records that the live workflow's
Opportunity `lane` enum is `TRIBAL | DATACENTER | GENERAL`, while the checked-in
`konative-twenty-intake.workflow.json` still emits `DATA_CENTER`, `GAMING`,
`TRAVEL`, `ENTERPRISE`. The JSON export is stale against the live workflow.
