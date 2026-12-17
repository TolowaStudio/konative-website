# Supabase decommission checklist — Konative

**Target:** Turn off Supabase project `tcbworxmlmxoyzcvdjhh` after D1 migration verified in production.

## Pre-flight

- [ ] `npm run d1:provision` — creates D1 + KV, patches `wrangler.jsonc`, applies schema
- [ ] `npm run d1:migrate-from-supabase` — copies all tables to D1
- [ ] Deploy Worker with D1/KV/AE bindings (`deploy.yml`)
- [ ] Verify `/tribal/index` loads from the target database
- [ ] Verify `/api/v1/map-data`, `/projects`, sponsors work on D1
- [ ] Wire Analytics Engine for `/api/v1/analytics/*` (replace `analytics_events` table)
- [ ] Update ingest scripts to write D1 instead of Supabase
- [ ] D1 backup workflow → R2 (`motion-backups/konative-intel/`)

## Remove from Cloudflare Worker secrets

- [ ] `NEXT_PUBLIC_SUPABASE_URL`
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- [ ] `SUPABASE_ANON_KEY`
- [ ] `SUPABASE_SERVICE_ROLE_KEY`

## Code cleanup (after 1 week stable)

- [ ] Remove `@supabase/supabase-js` from `package.json`
- [x] Delete `web/src/lib/supabase.ts` (KON-6)
- [x] Remove Supabase fallbacks from read paths (KON-6)
- [ ] Archive `web/supabase/` and `web/scripts/migrations/` (Postgres era)

## Supabase dashboard

- [ ] Export final backup from Supabase dashboard
- [ ] Pause or delete project `tcbworxmlmxoyzcvdjhh`
- [ ] Cancel Supabase billing

## Cost impact

Supabase Pro ~$25–45/mo → Cloudflare marginal ~$0 (within Workers Paid $5/mo plan).

## TOL-324 history (2026-11-17) — superseded

Slices 1–2 of TOL-324 routed reads through a runtime fallback layer. That layer, its
env switch and its readiness helpers were deleted in KON-6 (below); nothing in
`web/src` references them any more.

## Jeramey-only steps (cannot be done by an agent)

1. Pick the target database. The 2026-07-09 decision was Cloudflare D1, but the shop
   stack prohibits Cloudflare and `web/src/lib/db/runtime.ts` already has a Cloud Run +
   Postgres path (TOL-314 / TOL-321). The code now has one path (`@/lib/db`) that runs on
   either; the data still has to be copied into whichever one is chosen.
2. Apply the schema (`web/db/migrations/*.sql` for Cloud SQL, `web/d1/migrations/*.sql` for
   D1 — both now include `0002_market_intel_articles.sql`) and run the data copy
   (`npm run d1:migrate-from-supabase`, or the Postgres equivalent) with Supabase and target
   credentials. `market_intel_articles` is a new table in the target: it must be loaded from
   Supabase or the dashboard shows no articles.
3. Deploy, then confirm `curl -sf https://konative.com/api/v1/health` is 200 and that
   `/dashboard`, `/tribal/index`, `/projects` and one `/markets/<state>` load.

## KON-6 status (2026-12-16): live read paths are Supabase-free

Superseding the TOL-324 slice notes above: the dual-source fallback layer
(`supabaseFallback.ts`, `lib/supabase.ts`, `isPopulated.ts`, `countWithFallback`) is deleted.
Every live page and `/api/v1/*` intel route reads one database through `@/lib/db`
(D1 on Workers, Postgres via `DATABASE_URI` on Cloud Run). `grep -rni supabase web/src`
returns nothing, enforced by `web/src/lib/db/__tests__/singleDatastoreGuard.test.ts`.
`deploy-cloud-run.yml` and `web/Dockerfile` no longer carry Supabase env/secrets, and the deploy now passes `--remove-env-vars` so variables left on the Cloud Run service by earlier deploys are cleared (`--update-env-vars` alone never deletes).

`/api/v1/health` fails closed: a query error returns 503, and an empty
`dc_facilities`, `generation_pipeline` or `network_facilities` table also returns 503
(body lists `emptyTables`). The deploy smoke step already requires 200 when
`konative-DATABASE_URI` exists, so an unmigrated database now blocks the deploy.

Still open (operator / human-gated, not done by this change):

- [ ] Table inventory with row counts and `dc_facilities` count + checksum reconciliation across Supabase, D1 and Cloud SQL (needs live credentials).
- [ ] Load `market_intel_articles` into the target (the table now exists in both schemas, migration `0002`; the dashboard reads it). `water_sites` and `analytics_events` still have no D1/Cloud SQL table: the water health count reads `data_sources`; analytics events go to structured logs (`persistEvent.ts`) until a destination table is chosen.
- [ ] Retarget `web/scripts/*` seed/ingest scripts (still `@supabase/supabase-js`, devDependency only), then remove the dependency, `web/supabase/`, `d1-migrate.yml` and `d1:migrate-from-supabase`.
- [ ] Delete `konative-SUPABASE_SERVICE_ROLE_KEY` and the `NEXT_PUBLIC_SUPABASE_*` GitHub secrets; record the Supabase project retirement date here. (`signal-agent.yml` still references Supabase secrets.)
