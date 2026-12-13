# Konative leftover compute — operator runbook

**Linear:** TOL-316 (GCS tiles), TOL-322 (`konative-cron` Worker scheduler)  
**Updated:** 2026-11-28

Live site runs on **Cloud Run**. This doc covers tile and cron automation outside the app repo.

## Retired GitHub Actions (removed from repo)

| Workflow | Was firing | Now |
|----------|------------|-----|
| `refresh-tiles.yml` | Monthly/quarterly R2 uploads (403 / NotEntitled) | **Deleted** (KON-41 / TS-4697) |
| `ingest-weekly.yml` | Monday Canada queue + IESO (duplicated CF Worker) | **Deleted** (KON-41) |
| `ingest-news.yml` | Daily news ingest (KON-15) | Restored: 06:00 UTC via GCP Secret Manager auth |

`refresh-tiles.yml`, `ingest-weekly.yml`, and other Cloudflare/R2 workflows must stay deleted. Do not restore wrangler-based tile uploads. A future GCS tile refresh workflow belongs in a separate change once `GCS_TILES_BUCKET` and IAM are live.

No DNS changes. No Cloud Run deploy required for these workflow edits.

## Human action still required — TOL-322 Cloudflare Worker

The Worker **`konative-cron`** may still be deployed in Tolowa Studio Cloudflare (`e2b6ede12b96c7be2fe252c4b1e74bcf`). There is **no** deploy or clear script in this repo anymore — clear schedules via the Cloudflare dashboard or Workers API (account resources are operator-owned; do not delete from this ticket).

| Cron (UTC) | Target |
|------------|--------|
| `0 7 * * 1` | `GET https://konative.com/api/ingest-canada-queue` |
| `0 8 * * 1` | `GET https://konative.com/api/ingest-ieso` |

**Railway:** `workers/index.js` + `workers/railway.toml` were never deployed for Konative cron — no Railway cron to clear.

## Weekly ingest — Cloud Scheduler (TOL-547)

GCP Cloud Scheduler calls the live Cloud Run site (`https://konative.com`):

| Job | Cron (UTC) | Target |
|-----|------------|--------|
| `konative-ingest-canada-queue` | `0 7 * * 1` | `GET /api/ingest-canada-queue` |
| `konative-ingest-ieso` | `0 8 * * 1` | `GET /api/ingest-ieso` |

Definitions live in `web/scripts/scheduler/jobs.ts`; `web/scripts/scheduler/apply.ts` creates or updates them (re-runnable).

**Operator step (needs a gcloud login with `cloudscheduler.admin` and `secretmanager.secretAccessor` on `konative-CRON_SECRET`):**

```bash
cd web
npx tsx scripts/scheduler/apply.ts           # dry run, prints the redacted commands
npx tsx scripts/scheduler/apply.ts --apply   # creates the two jobs
gcloud scheduler jobs run konative-ingest-ieso --project=tolowa-studio --location=us-west1
gcloud run services logs read konative-website-staging --project=tolowa-studio --region=us-west1 --limit=20   # expect a 200 on /api/ingest-ieso
```

**Order matters:** create Scheduler jobs and confirm a 200, *then* clear any remaining Worker cron triggers in Cloudflare.

## TOL-316 GCS tiles

Map tiles are proxied at `/api/v1/tiles/*` using env:

- **`TILES_UPSTREAM_BASE`** (server) — origin fetched by the proxy (GCS/CDN base URL, no trailing slash)
- **`NEXT_PUBLIC_TILES_PUBLIC_BASE_URL`** (client) — when manifest `tilesUrl` values use this prefix, the map rewrites them to the same-origin proxy

ETL upload path uses **`GCS_TILES_BUCKET`** (`gcloud storage cp`). Provision buckets and IAM via `motion-ops`; do not re-enable R2.

### Verify after GCS cutover

```bash
curl -sfI "https://konative.com/api/v1/tiles/tiles/v1/manifest.json"
```

## Re-enable checklist (operator)

- [ ] `konative-cron` Worker schedules cleared (API shows 0 schedules)
- [ ] GCS bucket + IAM + `TILES_UPSTREAM_BASE` on Cloud Run
- [ ] Manifest `tilesUrl` values match `NEXT_PUBLIC_TILES_PUBLIC_BASE_URL` (or relative paths)
- [ ] Only **one** scheduler surface for weekly ingest: Cloud Scheduler (TOL-547)

## References

- `web/AGENTS.md` — frozen news ingest / platform truth
- Root `CLAUDE.md` — Cloud Run platform truth