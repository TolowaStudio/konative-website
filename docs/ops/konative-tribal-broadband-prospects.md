# Public-source tribal broadband prospects

The checked-in dataset is organization-level and source-cited. It is not a
mailable audience. Live Federal Register / BIA fetch was blocked in the
2026-08-31 Cursor session; the acquisition queue is the executable next step.

```bash
node scripts/konative-tribal-broadband-prospects.mjs \
  --output-dir /absolute/private/output/path
```

That writes `prospect-validation.json` and `acquire-public-sources.sh`. Review
site terms before running the BIA directory step. Do not harvest personal
emails.

```bash
node --test scripts/test-konative-tribal-broadband-prospects.mjs
```
