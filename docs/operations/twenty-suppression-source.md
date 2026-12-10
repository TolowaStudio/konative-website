# Twenty suppression source (K-09 / KON-47)

Konative has **one** outreach suppression source: Twenty `people` with either
`doNotContact = true` or `outreachStatus` in `DNC`, `OPTED_OUT`, or `BOUNCED`.
The runtime check lives in `web/src/lib/outreach/suppression.ts`; send paths are
documented in `web/src/lib/outreach/sendPaths.ts`.

## Populate Twenty (operational)

1. Export Mailgun unsubscribe/bounce, Ghost unsubscribes, manual DNC, and
   TOL-3553 July 2026 bulk recipients into a JSON file (no secrets in Git):

   ```json
   {
     "records": [
       { "email": "example@tribe.gov", "mark": "OPTED_OUT", "source": "mailgun" },
       { "email": "bounce@example.com", "mark": "BOUNCED", "source": "mailgun" },
       { "email": "bulk-no-reply@example.com", "mark": "DNC", "source": "tol-3553" }
     ]
   }
   ```

2. Dry-run:

   ```bash
   TWENTY_API_URL=… TWENTY_API_TOKEN=… \
     node scripts/konative-twenty-suppression-sync.mjs --input /path/to/suppressions.json
   ```

3. Apply (writes `undo-*.json` **outside** the repo; default
   `~/konative-private/suppression-sync`):

   ```bash
   TWENTY_API_URL=… TWENTY_API_TOKEN=… \
     node scripts/konative-twenty-suppression-sync.mjs \
       --input /path/to/suppressions.json \
       --apply --output-dir ~/konative-private/suppression-sync
   ```

## Verify in code (no send)

From `web/`:

```bash
npm test -- src/lib/outreach/__tests__/suppression.test.ts src/lib/outreach/__tests__/sendPaths.test.ts
```

Set `KONATIVE_SUPPRESSED_TEST_EMAIL` in staging to an address marked suppressed
in Twenty; any K-10/K-11/K-12 path should block it before Mailgun or Ghost.

Send channels remain **off** until explicitly enabled (`INQUIRY_AUTO_REPLY_ENABLED`, campaign gates, etc.).