# Twenty suppression source (K-09)

One list, in Twenty. The shared check in `web/src/lib/outreach/suppression.ts` reads only that list and fails closed.

| Mark | Twenty record |
|---|---|
| Do-not-contact | `doNotContact = true` |
| Opt-out | `doNotContact = true` and `outreachStatus = OPTED_OUT` |
| Bounce | `mailable = false` |
| Legacy queue | `outreachStatus = QUEUED` (already on the people; the check blocks it) |
| July 2026 bulk recipients (TOL-3553) | a note titled `konative-suppression:july-2026-bulk` whose target is the person |

`DNC` and `BOUNCED` are not values on the live Person enum. The writer refuses them.

| Path | What calls the check | Stays off until |
|---|---|---|
| K-10 inquiry acknowledgement | `evaluateInquiryAutoReply` on `POST /api/contact` | `INQUIRY_AUTO_REPLY_ENABLED=true`. This route does not send the reply. |
| K-11 newsletter confirmation | `checkTwentySuppression` before the Ghost magic link | No newsletter issue is sent by this path. |
| K-12 campaign dispatch | `sendOutreachEmail`, `dispatchCanaryBatchMailgun`, `scripts/ntia-outreach-send.ts` | `KONATIVE_CAMPAIGN_SEND_ENABLED=true` |
| Tribal Resend script | `scripts/tribal-outreach-send.ts` before a live send | `ALLOW_TRIBAL_OUTREACH_LIVE=true` and `--live` |

## Import

The export JSON stays outside the repo.

```json
{
  "records": [
    { "email": "person@example.com", "kind": "opt-out", "source": "ghost" },
    { "email": "person@example.com", "kind": "bounce", "source": "mailgun" },
    { "email": "person@example.com", "kind": "do-not-contact", "source": "manual" },
    { "email": "person@example.com", "kind": "july-2026-bulk", "source": "tol-3553" }
  ]
}
```

```bash
export TWENTY_API_URL=https://crm.tolowastudio.com
export TWENTY_API_TOKEN=...   # never commit this

node scripts/konative-twenty-suppression-sync.mjs \
  --input /absolute/private/suppressions.json

node scripts/konative-twenty-suppression-sync.mjs \
  --input /absolute/private/suppressions.json \
  --apply \
  --output-dir /absolute/private/suppression-sync
```

The writer looks people up by primary email. It does not page the whole workspace. An address that exists only as an additional email is not merged into that person.

Dry-run is the default. `--apply` checks that Twenty has the live fields, then writes `undo-*.json` (mode 0600) outside the repo. Undo deletes notes this run created, restores prior field values, and deletes people this run created:

```bash
node scripts/konative-twenty-suppression-sync.mjs \
  --undo /absolute/private/suppression-sync/undo-....json --apply
```

Do the first apply on a one-row file and confirm the person in Twenty before the full file. This tool does not send mail.

Proof addresses, not the July cohort: `k09-suppression-test@example.com` (do-not-contact) and `k09-july-bulk-test@example.com` (July note). `assertNotSuppressed` blocks both. `scripts/test-konative-twenty-suppression-sync.mjs` fails if that block disappears, and it fails if K-10, K-11, or K-12 stop calling the shared check.

`web/src/lib/outreach/__tests__/k09SendPaths.test.ts` applies a two-row TOL-3553 fixture through the writer, then asserts `assertNotSuppressed` blocks those addresses and that the checker queries the same note title. That fixture is not the live cohort.

The TOL-3553 recipient file is not in this repo. Load it with `kind` `july-2026-bulk` when the export is available. `motion-mailgun-api-key` was disabled on 2026-12-14, so the Mailgun bounce and unsubscribe lists could not be exported in that run. The ~101 July 2026 recipients stay unmarked until that export exists.
