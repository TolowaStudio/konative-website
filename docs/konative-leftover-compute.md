# Konative leftover compute — operator runbook

**Linear:** TOL-316 (GCS tiles), TOL-322 (`konative-cron` Worker scheduler), KON-7 (weekly ingest audit)  
**Updated:** 2026-12-13 — audit: `docs/operations/kon-7-weekly-ingest-audit.md`

Live site runs on **Cloud Run**. This doc covers tile and cron automation outside the app repo.

## GitHub Actions (repo state)

| Workflow | Was firing | Now |
|----------|------------|-----|
| `refresh-tiles.yml` | Monthly/quarterly R2 uploads (403 / NotEntitled) | **Deleted** (KON-41) — do not restore wrangler/R2 uploads |
| `ingest-news.yml` | Daily news ingest (KON-15) | Restored: 06:00 UTC via GCP Secret Manager auth |
| `ingest-weekly.yml` | Monday Canada queue + IESO (duplicated CF Worker) | Schedule removed **2026-08**; last `schedule` run **2026-08-24** (failure); `workflow_dispatch` only and fails fast (KON-7) |

`refresh-tiles.yml` and other Cloudflare/R2 tile workflows must stay deleted. A future GCS tile refresh workflow belongs in a separate change once `GCS_TILES_BUCKET` and IAM are live. Do **not** re-add `on.schedule` to `ingest-weekly.yml` — weekly ingest is Cloud Scheduler only.

No DNS changes. No Cloud Run deploy required for these workflow edits.

## Human action still required — TOL-322 Cloudflare Worker

The Worker **`konative-cron`** may still be deployed in Tolowa Studio Cloudflare (`e2b6ede12b96c7be2fe252c4b1e74bcf`). There is **no** deploy or clear script in this repo anymore — clear schedules via the Cloudflare dashboard or Workers API (account resources are operator-owned; do not delete from this ticket).

| Cron (UTC) | Target |
|------------|--------|
| `0 7 * * 1` | `GET https://konative.com/api/ingest-canada-queue` |
| `0 8 * * 1` | `GET https://konative.com/api/ingest-ieso` |

**Railway:** `workers/index.js` + `workers/railway.toml` were never deployed for Konative cron — no Railway cron to clear.

## KON-7 verification (2026-12-09)

| Check | Result |
|-------|--------|
| `ingest-weekly.yml` enabled / firing | **No schedule** (`workflow_dispatch` only; fails fast). Last **scheduled** GitHub run: **2026-08-24** UTC (`event=schedule`, `conclusion=failure` — missing repo `CRON_SECRET`). No scheduled runs after TOL-322 disabled the cron. |
| Newest Canada-queue rows (Supabase `interconnection_queue`) | **2026-08-09** `last_updated` before fix; **2026-12-09** after `GET /api/ingest-canada-queue` (2 528 rows refreshed). |
| Newest IESO rows | Supabase queue same cadence; Sanity `dataCenterProject` with `source=ieso_queue` newest **`_updatedAt` 2026-12-09T05:47:19Z** after `GET /api/ingest-ieso`. |
| Live scheduler | **GCP Cloud Scheduler** (`us-west1`, `tolowa-studio`): `konative-ingest-canada-queue`, `konative-ingest-ieso` — created via `web/scripts/scheduler/apply.ts --apply`. Manual `jobs run` on IESO returned **HTTP 200** (`User-Agent: Google-Cloud-Scheduler`). |
| Duplicate surfaces | GitHub weekly workflow **off**; CF Worker schedules should still be cleared per TOL-322 below. |

## Scheduled ingest — the one scheduler surface is Cloud Scheduler (TOL-547)

Canada queue + IESO ingest had no live scheduler until KON-7 (2026-12-09): the Worker above and `ingest-weekly.yml` were the only callers, and both were retired without Cloud Scheduler jobs being applied. Cloudflare is not in the stack, so the replacement is GCP Cloud Scheduler calling the live Cloud Run site (`https://konative.com`), same Monday UTC slots as before:

| Job | Cron (UTC) | Target |
|-----|------------|--------|
| `konative-ingest-canada-queue` | `0 7 * * 1` | `GET /api/ingest-canada-queue` |
| `konative-ingest-ieso` | `0 8 * * 1` | `GET /api/ingest-ieso` |
| `konative-ingest-eia860m` | `0 9 8 * *` (monthly) | `GET /api/ingest-eia860m` |

Definitions live in `web/scripts/scheduler/jobs.ts`; `web/scripts/scheduler/apply.ts` creates or updates them (re-runnable). The routes have `maxDuration = 300`, so the jobs use a 320s attempt deadline (Scheduler's 180s default would cut them off). Region `us-west1`, project `tolowa-studio`.

**Operator step (needs a gcloud login with `cloudscheduler.admin` and `secretmanager.secretAccessor` on `konative-CRON_SECRET`):**

```bash
cd web
npx tsx scripts/scheduler/apply.ts           # dry run, prints the redacted commands
npx tsx scripts/scheduler/apply.ts --apply   # creates or updates the three jobs
gcloud scheduler jobs run konative-ingest-ieso --project=tolowa-studio --location=us-west1
gcloud run services logs read konative-website-staging --project=tolowa-studio --region=us-west1 --limit=20   # expect a 200 on /api/ingest-ieso
```

`jobs run` fires a real ingest (it upserts into Sanity), which is the point: it proves the token, URL and deadline end to end. Do it once, then check the Sanity `ingestionRun` / project documents for fresh `_updatedAt`.

The token sits in each job's header (Scheduler has no secret references), so after rotating `konative-CRON_SECRET`, run `--apply` again.

### EIA-860M (KON-79)

`konative-ingest-eia860m` is defined here but **not yet applied to Cloud Scheduler**; a follow-up ticket applies it and proves a run.

The route tries eia.gov, then the newest workbook in the Zenodo archive "PUDL Raw EIA Form 860M" (read with range requests). It records the workbook month and source in `data_sources.notes` for key `eia_860m`, and never loads an older month over a newer one. A missing month counts as `2026-11`.

- 200 `skipped: false`: loaded.
- 200 `skipped: true`: the only reachable workbook is older than the loaded month. `failures` says why eia.gov was not used. Zenodo publishes later than EIA, so repeated skips mean eia.gov is refusing Cloud Run and the data is ageing.
- 502: neither source gave a usable workbook; `sources` lists each status. Both tables are unchanged.

**Order matters:** create the Scheduler jobs first, confirm one 200, *then* clear any remaining Worker cron triggers in Cloudflare.

Not covered: `/api/v1/queue/ingest` (the Supabase `interconnection_queue` nightly, 07:00 UTC, dropped with `vercel.json` on Jul 3) and news ingest (frozen on purpose). Add either as another entry in `INGEST_JOBS` if wanted; the test pins the current list so that is a deliberate change.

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
- [x] Cloud Scheduler weekly ingest jobs exist and one manual run returned 200 (KON-7, 2026-12-09)
- [ ] GCS bucket + IAM + `TILES_UPSTREAM_BASE` on Cloud Run
- [ ] Manifest `tilesUrl` values match `NEXT_PUBLIC_TILES_PUBLIC_BASE_URL` (or relative paths)
- [x] News ingest restored by KON-15 (`ingest-news.yml`, GCP Secret Manager auth); not part of the weekly Cloud Scheduler surface
- [ ] Only **one** scheduler surface for weekly ingest: Cloud Scheduler (TOL-547). Not GHA `schedule`, not the Worker

## References

- `web/AGENTS.md` — frozen news ingest / platform truth
- Root `CLAUDE.md` — Cloud Run platform truth