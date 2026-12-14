# Twenty suppression source (K-09)

One list, in Twenty. Opt-outs, bounces, do-not-contact, and the July 2026 bulk recipients (TOL-3553) are `people` rows with `doNotContact = true` and `outreachStatus` of `DNC`, `OPTED_OUT`, or `BOUNCED`. The send check in `web/src/lib/outreach/suppression.ts` reads only that list and fails closed.

| Path | What calls the check | Stays off until |
|---|---|---|
| K-10 inquiry acknowledgement | `sendInquiryAutoReply` on `POST /api/contact` | `INQUIRY_AUTO_REPLY_ENABLED=true` |
| K-11 newsletter confirmation | `checkTwentySuppression` before the Ghost magic link | no issue is sent by this path |
| K-12 campaign dispatch | `dispatchCanaryBatchMailgun` and `scripts/ntia-outreach-send.ts` | `KONATIVE_CAMPAIGN_SEND_ENABLED=true` |

## Import

The export JSON stays outside the repo. Shape:

```json
{
  "records": [
    { "email": "person@example.com", "mark": "OPTED_OUT", "source": "mailgun" },
    { "email": "person@example.com", "mark": "BOUNCED", "source": "mailgun" },
    { "email": "person@example.com", "mark": "DNC", "source": "ghost" },
    { "email": "person@example.com", "mark": "DNC", "source": "tol-3553" }
  ]
}
```

`mark` is `DNC`, `OPTED_OUT`, or `BOUNCED`. July 2026 bulk recipients use `DNC` and `source` `tol-3553`. An address with no Twenty person is created as a suppressed contact. Conflicting marks for one person abort the run.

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

Dry-run is the default. `--apply` checks that Twenty can store the fields, then writes `undo-*.json` (mode 0600) outside the repo. Undo restores prior field values and deletes people this run created:

```bash
node scripts/konative-twenty-suppression-sync.mjs \
  --undo /absolute/private/suppression-sync/undo-....json --apply
```

Do the first apply on a one-row file and confirm the person in Twenty before the full file. This tool does not send mail.
