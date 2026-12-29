# Data layer for Konative

**Updated 2026-12-24.**

## Current data layer

| Layer | Store | What |
|-------|-------|------|
| **CMS / curated content** | [Sanity](https://sanity.io) | Pages, tribal/news editorial, form submissions, site settings |
| **Tabular intelligence** | **Postgres** via `DATABASE_URI` | Intelligence tables: pages, `/api/v1/*`, and the `web/scripts/*` seed + ingest scripts |
| **Newsletter** | Kit (form `10232167`) | The Konative Briefing signups |
| **Blog / issue archive** | Ghost (Railway) | `/blog` and past issues on `/dispatch` |

## Local setup

```bash
cd web
cp .env.local.example .env.local
# Fill in Sanity + DATABASE_URI + site URL vars (see below)
npm ci
npm run dev
```

Dev server: **http://localhost:3005**

## Environment variables

**Sanity (CMS):**

- `NEXT_PUBLIC_SANITY_PROJECT_ID`
- `NEXT_PUBLIC_SANITY_DATASET` (usually `production`)
- `SANITY_API_TOKEN` (Editor token with write access)

**Intel Postgres (pages, `/api/v1/*`, seed + ingest scripts):**

- `DATABASE_URI` (server-only connection string; the site and every script share this one variable)

**Site:**

- `NEXT_PUBLIC_SITE_URL` (e.g. `https://konative.com`)

See `web/.env.local.example` for Ghost, Resend, CRM webhook, and other optional vars.

## Production secrets

Runtime secrets are read from the **Phase** app `konative` when the container boots (`web/docker/phase-secrets.mjs`). The scheduled signal agent (`.github/workflows/signal-agent.yml`) reads `DATABASE_URI` from the GitHub Actions secret of the same name. Do not configure production credentials in Vercel, Builder.io, or Cloudflare Worker bindings.

Build-time `NEXT_PUBLIC_*` values are passed from **GitHub Actions secrets** during the Docker build step in the same workflow.

## Historical note

An intermediate migration doc described **Cloudflare D1 / R2 / KV** as the intelligence data plane. That direction was not kept. KON-6 removed the Supabase client, REST access and keys from the code. `DATABASE_URI` still connects to the Postgres server hosted in the original Supabase project; moving that server is an open operator decision (`docs/supabase-decommission-checklist.md`).
