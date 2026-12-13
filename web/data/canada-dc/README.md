# Canada Datacenter Dataset

Research-backed inventory for Konative map, market pages, and `/canada` intelligence.

## Files

| Path | Purpose |
|------|---------|
| `research/facilities.csv` | Operational colo/hyperscale/telecom DCs (110 rows) |
| `research/projects.csv` | Pipeline + stalled/blocked projects (35 rows) |
| `research/sources.json` | Citation URL per `source_id` |
| `research/province-rollups.json` | QA targets per province |
| `research/geocode-cache.json` | Nominatim cache from research pass |

## Maintenance workflow

1. **Research update** — edit CSVs with new facilities/projects; add `sources.json` entry per row.
2. **Seed Sanity** — `npm run seed:canada-dc` (requires `SANITY_API_TOKEN` in `.env.local`).
3. **Queue sync** — `npm run ingest:canada-queue` promotes AESO/HQ/BCH/IESO load rows weekly (cron: Monday 07:00 UTC).
4. **Verify** — `npm run verify:canada-dataset` (local CSV QA); `npm run verify:canada-dataset:sanity` after seed.

## Automated refresh

**Scheduler surface (only one):** GCP Cloud Scheduler in project `tolowa-studio`, region `us-west1` — jobs `konative-ingest-canada-queue` and `konative-ingest-ieso`. Definitions: `web/scripts/scheduler/jobs.ts`; apply: `npx tsx web/scripts/scheduler/apply.ts --apply`. Not GitHub Actions (`ingest-weekly.yml` is dispatch-only and fails fast). See `docs/operations/kon-7-weekly-ingest-audit.md`.

| Cloud Scheduler job | Cron (UTC) | Target |
|---------------------|------------|--------|
| `konative-ingest-canada-queue` | Mon 07:00 | `GET https://konative.com/api/ingest-canada-queue` (Supabase queue → Sanity) |
| `konative-ingest-ieso` | Mon 08:00 | `GET https://konative.com/api/ingest-ieso` (IESO JSON → Sanity) |

News ingest is a separate surface (restored by KON-15 via `ingest-news.yml`); it is not part of the weekly Cloud Scheduler jobs above.

Manual CSV updates should run monthly or when major operators announce new builds.

## Data quality rules

- Operational rows require address-level lat/lng (no province centroids).
- Queue-sourced rows may use region centroids at `extractionConfidence: 0.65`.
- Set `verified: true` in Sanity Studio to lock a record from automated overwrites.
- Dedupe: same operator within 500 m merges at seed time.
