# KON-7 — Canada-queue + IESO weekly ingest audit

**Date:** 2026-12-09  
**Repo:** `tolowa-studio/konative-website`  
**Outcome:** Ingest **matters** (Canada map + queue API). Before 2026-12-09 there was no live weekly scheduler (GHA schedule off since Aug 2026; TOL-547 apply had not been run). **Single scheduler surface:** GCP Cloud Scheduler jobs `konative-ingest-canada-queue` and `konative-ingest-ieso` in `us-west1` / `tolowa-studio` — applied 2026-12-09 via `web/scripts/scheduler/apply.ts --apply` (see verification table in `docs/konative-leftover-compute.md`).

## `ingest-weekly.yml` — enabled and firing?

| Check | Result |
|-------|--------|
| Workflow file state (GitHub) | **Active** (workflow exists) |
| `on.schedule` cron | **Removed** (TOL-322) — only `workflow_dispatch` remains |
| Manual dispatch | **Fails fast** (exits 1; does not call ingest endpoints) |
| Recent scheduled runs | **Last `schedule` event: 2026-08-24T07:59:42Z** — `conclusion: failure` (and prior Mondays back to July 2026, all failures) |
| Runs after 2026-08-24 | **None** with `event: schedule` (verified via `gh run list --workflow=ingest-weekly.yml`) |

**Conclusion:** GitHub Actions is **not** a live scheduler for Canada-queue or IESO. It must stay dispatch-only.

## Newest datastore rows (production)

Probed via public `GET https://konative.com/api/v1/queue` (Supabase `interconnection_queue.last_updated` as `lastUpdated`) and `GET https://konative.com/api/v1/map-data` (Sanity `dataCenterProject`).

| Store | Scope | Newest evidence (2026-12-09 probe) |
|-------|--------|-------------------------------------|
| Supabase `interconnection_queue` | **IESO** | `2026-12-09T05:44:51.492Z` (1,833 rows in ON radius query) |
| Supabase `interconnection_queue` | **AESO** | `2026-12-09T05:44:51.013Z` (419 rows in AB radius query) |
| Supabase `interconnection_queue` | **HQ** | No rows returned in QC radius query (0) |
| Supabase `interconnection_queue` | **BCH** | No rows returned in BC radius query (0) |
| Sanity `dataCenterProject` | **`ieso_queue` source** | **152** on map (`/api/v1/map-data`); newest `_updatedAt` **2026-12-09T05:47:19Z** after manual `GET /api/ingest-ieso` (operator verification, same day) |

Pre-fix staleness: Supabase queue newest `last_updated` was **2026-08-09** until `GET /api/ingest-canada-queue` on 2026-12-09 refreshed **2,528** rows (`docs/konative-leftover-compute.md`).

## Other scheduler surfaces (must not compete)

| Surface | Status (2026-12-09) |
|---------|---------------------|
| `.github/workflows/ingest-weekly.yml` | Schedule removed; blocked manual dispatch |
| Cloudflare Worker `konative-cron` | Documented as still deployed until `scripts/cloudflare-clear-konative-cron.mjs` — **clear after Cloud Scheduler is live** (`docs/konative-leftover-compute.md`) |
| GCP Cloud Scheduler `konative-ingest-canada-queue` / `konative-ingest-ieso` | **Live** (2026-12-09): created via `apply.ts --apply`; manual `gcloud scheduler jobs run konative-ingest-ieso` → **HTTP 200** (`User-Agent: Google-Cloud-Scheduler`). |

## Operator — make Cloud Scheduler the only live weekly caller

```bash
cd web
npx tsx scripts/scheduler/apply.ts           # dry-run (redacted)
npx tsx scripts/scheduler/apply.ts --apply   # create/update both jobs (needs cloudscheduler.admin + secret accessor)

gcloud scheduler jobs list --project=tolowa-studio --location=us-west1
gcloud scheduler jobs run konative-ingest-ieso --project=tolowa-studio --location=us-west1
# Confirm 200 in Cloud Run logs for /api/ingest-ieso and /api/ingest-canada-queue

# Then clear CF Worker crons (TOL-322):
# CLOUDFLARE_API_TOKEN=... node scripts/cloudflare-clear-konative-cron.mjs
```

Re-probe queue freshness: `npx tsx scripts/scheduler/probe-queue-freshness.ts`.

## Does ingest matter?

**Yes.** Canada market pages and the datacenter map consume Sanity queue-sourced projects (`ieso_queue`, `aeso_queue`, etc.) and `/api/v1/queue`. Retiring ingest would stall Ontario/Alberta queue intelligence on the public site.