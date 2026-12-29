# Konative deploy readiness checklist

**Updated 2026-12-04.** Use this before treating a production deploy as ready. Platform truth: **Cloud Run** (`konative-website-staging`), **Sanity** CMS, **Postgres** (`DATABASE_URI`) datastore, deploy via **`.github/workflows/deploy-cloud-run.yml`**.

## GitHub → GCP auth

- [ ] Repository vars set: `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT` (see `scripts/gcp-provision-konative.sh`)
- [ ] Workflow `Deploy to Cloud Run (staging)` runs on push to `main` when `web/**` changes (or trigger manually)

## Build secrets (GitHub Actions)

These are passed as Docker build args in the workflow:

- [ ] `NEXT_PUBLIC_SITE_URL`
- [ ] `NEXT_PUBLIC_SANITY_PROJECT_ID`, `NEXT_PUBLIC_SANITY_DATASET`
- [ ] `NEXT_PUBLIC_GHOST_URL`, `NEXT_PUBLIC_GHOST_CONTENT_API_KEY`
- [ ] Optional: `NEXT_PUBLIC_GTM_ID`, `NEXT_PUBLIC_SENTRY_DSN`

## PostHog ingest (GitHub repository variable at **image build**)

konative.com must load the **konative-web** PostHog project public ingest token only (Wave 1 / KON-43). The deploy workflow reads it from the GitHub repository variable `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` at Docker build time (KON-76: no Secret Manager read) — not the shared Tolowa Studio roll-up ingest secret or project `620985`.

- [ ] Repository variable `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` is set on `TolowaStudio/konative-website` (empty leaves analytics off; the deploy still succeeds)
- [ ] After deploy, client bundles include a single `phc_…` token and **not** project `620985`; session replay stays off in `PostHogAnalytics.tsx`

```bash
# set once (never commit phc_ tokens):
gh variable set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN --repo TolowaStudio/konative-website
```

## Runtime secrets (GCP Secret Manager → Cloud Run)

Bound at deploy via `--set-secrets` in the workflow (prefix `konative-`):

- [ ] `SANITY_API_TOKEN`
- [ ] `BREVO_API_KEY`, `BREVO_FROM`, `BREVO_TO` (GSM: `konative-BREVO_*`; no `RESEND_*` on Cloud Run)
- [ ] Ghost: `GHOST_URL`, `GHOST_ADMIN_API_KEY`, `GHOST_CONTENT_API_KEY`
- [ ] Intake / ops: `TWENTY_INTAKE_WEBHOOK_URL`, `TWENTY_INTAKE_WEBHOOK_TOKEN`, `CRON_SECRET`, `NEWS_INGEST_TOKEN`, `ANTHROPIC_API_KEY`
- [ ] `DATABASE_URI` (required: `/api/v1/health` is 503 without it)

## Post-deploy verification

```bash
gh run list --workflow=deploy-cloud-run.yml --branch main
curl -sf https://konative.com -o /dev/null -w "homepage: %{http_code}\n"   # expect 200
curl -sf https://konative.com/api/v1/health                                  # expect healthy JSON
```

- [ ] Homepage returns `200`
- [ ] `/api/v1/health` returns `200` when `DATABASE_URI` is configured and the intel tables are populated (503 when empty or unreachable)
- [ ] Sanity Studio reachable at `/studio` when CMS env is set
- [ ] DNS still points at the live Cloud Run front door (see `web/docs/dns-setup.md`)

## Not in scope (retired platforms)

Do **not** use these for Konative application hosting or production secrets:

- Vercel project env / deploy hooks
- Builder.io hosting or preview as the live site source
- Cloudflare Workers / OpenNext / `wrangler secret put` for this app

## Reference

- Root platform table: **`CLAUDE.md`**
- DNS: **`web/docs/dns-setup.md`**
- Data layer: **`web/docs/database-setup.md`**
- Email: **`web/docs/email-setup.md`**
