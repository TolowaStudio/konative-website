# News ingest schedule (KON-15)

The live `/news` desk is fed by RSS/Atom sources registered in Sanity (`newsSource`).

## Automatic runs

| Trigger | Schedule | Target |
|---------|----------|--------|
| GitHub Actions `Konative Daily Ingest — News` | `0 6 * * *` UTC (daily) | `GET https://konative.com/api/ingest-news` |
| Manual | `workflow_dispatch` on the same workflow | Same endpoint |

Auth: Bearer token from GCP Secret Manager (`konative-NEWS_INGEST_TOKEN`, fallback `konative-CRON_SECRET`). The workflow uses Workload Identity Federation — same repo variables as `deploy-cloud-run.yml` (`GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT`).

## Local / one-off

```bash
cd web
npm run ingest:news
```

Requires `SANITY_API_TOKEN`, `NEWS_INGEST_TOKEN` (or `CRON_SECRET`) in the environment.

## Display window

Public `/news` lists stories from the last **7** days (`NEWS_CURATION_WINDOW_DAYS` in `src/lib/newsConstants.ts`). Older Sanity documents are retained but not shown. Off-topic matches are dropped at ingest and filtered on the default desk view (`isKonativeNewsOnTopic`).