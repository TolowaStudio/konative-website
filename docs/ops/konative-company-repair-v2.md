# Konative company repair v2 — fail-closed dry run

This package plans the v2 Twenty relationship repair from
`config/konative-company-repair-v2.json`. It does not mutate Twenty.

## What it plans

- four company creates (Yakama Nation, Yakama Nation Networks, Lummi tribal government, Lummi Nation Connect)
- seven existing-company identity normalizations
- 27 person-to-company reassignments (21 in the eligible extract, 6 elsewhere in the live CRM)
- quarantine of the five concatenated companies; no deletes
- a rollback inverse mapping written conceptually *before* the first reassignment
- before/after hashes compared to the 2026-08-31 v2 proposal

Zero-person duplicate UUIDs named in v2 prose are **not invented**. They appear as mismatches until a later read publishes the UUIDs.

## Distinctions this tool will not collapse

| Layer | This tool |
|---|---|
| Company-relationship repair | Yes, planned only |
| Commercial classification / ICP | No |
| Cohort membership | Reported as a simulation consequence, not applied |
| Campaign authority / send | Never |

## Run

```bash
node scripts/konative-twenty-company-repair.mjs \
  --output-dir /absolute/private/output/path
```

`--apply` is refused. The command that would have written Twenty is not executed.

## Test

```bash
node --test scripts/test-konative-twenty-company-repair.mjs
```

## Human approval still required

An approval must name the four creates, seven normalizations, 27 reassignments, five quarantines, rollback, post-write audit, and the no-send boundary. Until then the correct action is no Twenty write.
