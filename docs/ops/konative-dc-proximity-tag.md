# Konative DC proximity tag (KON-51)

Tool: `scripts/konative-dc-proximity-tag.mjs`. Tests: `scripts/test-konative-dc-proximity-tag.mjs`.

## Rule

Tag only. Adds `DC_PROXIMITY` on **Company** `relationshipTags` and one evidence **Note** per matched company. No email, drafts, sequences, or campaign enrolment. Does not edit people records.

Staging (G8) always runs before any Twenty write. Vendors and robot domains are excluded (same hygiene as warm-path / K-08 inventory).

## Metadata

`config/twenty-company-relationship-tags.json` is the field-metadata source of truth. Apply once per workspace (idempotent):

```bash
# dry-run (default): reports whether PATCH would add DC_PROXIMITY
node scripts/konative-dc-proximity-tag.mjs \
  --output-dir /absolute/private/path \
  --token-secret motion-twenty-crm-api-token \
  --apply-metadata

# live workspace write (idempotent):
node scripts/konative-dc-proximity-tag.mjs ... --apply-metadata --apply-metadata-write
```

## Run

Output must live **outside** the git repo.

1. **Stage** (read-only Twenty + match):
   ```bash
   node scripts/konative-dc-proximity-tag.mjs \
     --output-dir /absolute/private/path \
     --token-secret motion-twenty-crm-api-token \
     [--projects config/konative-dc-proximity-projects.json] \
     [--geocode-cache /path/geocode-cache.json]
   ```
   Writes `staged.json`, `staged.csv`, and `report.md`. Prints SHA-256 of `staged.json`.

2. **Apply** (after human review of staged file):
   ```bash
   node scripts/konative-dc-proximity-tag.mjs \
     --output-dir /absolute/private/path \
     --token-secret motion-twenty-crm-api-token \
     --apply \
     --staged /absolute/private/path/staged.json \
     --approval-sha256 <sha256 from stage> \
     [--limit 50]
   ```

`apply-result.json` records `message_campaigns` and `messages` counts before/after (expect unchanged campaigns; messages unchanged by this tool).

## Project list

Default: `config/konative-dc-proximity-projects.json` (public announcement URLs, US/CA, rolling 24-month window). Replace or extend that file as new campuses are announced.

## Undo

`apply-result.json` lists `note_id` values — `deleteNote` each. Remove `DC_PROXIMITY` from `relationshipTags` manually if reversing tags.