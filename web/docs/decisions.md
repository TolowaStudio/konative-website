# Decisions Log

## Purpose
Capture architecture decisions that affect the future WebOS starter.

## Entry format
### YYYY-MM-DD — Title
- Context:
- Decision:
- Why:
- Tradeoffs:
- Affected files:

## Initial assumptions
- Payload CMS + Next.js is the starter stack
- Konative is Site 0
- Vercel is acceptable for initial deployment speed
- Future multi-tenant evolution happens after starter validation

### 2026-04-15 — Canonical app in `web/`, Vercel project `konative-site`
- Context: A parallel `konative-site/` folder and an older static marketing app in `web/` caused duplicate sources and mismatched Vercel project names (`konative-website` vs `konative-site`).
- Decision: **One app**: the Payload + Next implementation lives only in **`web/`**. The Vercel project name **`konative-site`** is the default in `scripts/vercel-bootstrap.sh` and infra docs. Deprecated duplicate folders and large inbox exports were removed from the working tree; AI OS markdown playbooks live under **`docs/ai-os/`**.
- Why: Single source of truth for Git, CI, and deploy; fewer path mistakes (`web/.env.local` vs nested folder).
- Tradeoffs: Anyone with links to the old `konative-website` Vercel project must migrate env vars, domains, and Postgres/Blob links to **`konative-site`** (or rename the project in Vercel to match).
- Affected files: `web/**`, root `README.md`, `CLAUDE.md`, `scripts/vercel-bootstrap.sh`, `web/docs/database-setup.md`, `web/docs/deploy-readiness-checklist.md`, `web/docs/dns-setup.md`, `web/docs/analytics-setup.md`, `web/next.config.ts`, `docs/ai-os/*`

### 2026-12-03 — K-E1 snapshot desk template, accuracy bar, delivery gate
- Context: Deal engine v2 needs a consistent One-Site / Continuity Snapshot desk artifact with named provenance per field, a written accuracy bar before any auto-send, human approval, and G3 “budgetary, not a quote” labeling. Automated delivery waits on K-14.
- Decision: Add `@/lib/snapshotDesk/*` (field template, `evaluateAccuracyBar`, `renderSnapshotDesk`, `decideSnapshotDelivery`); docs under `docs/deal-engine/`; env `SNAPSHOT_DESK_AUTO_DELIVER_ENABLED` and `SNAPSHOT_DESK_K14_UNBLOCKED` both default off.
- Why: Mirrors K-10 fail-closed gating; keeps buyer-facing figures labeled; holds unattended paths until dependencies ship.
- Tradeoffs: No UI or Twenty write path in this slice — desk uses render + manual send until K-14 wires delivery.
- Affected files: `web/src/lib/snapshotDesk/**`, `docs/deal-engine/k-e1-*.md`, `web/.env.local.example`

### 2026-12-04 — K-E6 channel partner program (deal engine v2)
- Context: Carrier/CLEC referral partners (FiberUnity pilot) need written agent-of-record and split terms, Pathfinder conflict checks, and G10 naming gates before automation.
- Decision: Add `docs/deal-engine/k-e6-*` runbooks plus `web/src/lib/channelPartner/*` (terms evaluator, Pathfinder check, env-gated automation). Partnership contact intake routes to `channel-partner-desk` in CRM webhook payload. Rates stay out of the public repo (G4).
- Why: Same pattern as K-E1 snapshot desk — testable gates, human workflow first, automation off until Jake + K-14.
- Tradeoffs: FiberUnity registry flags default false until human updates code or a future private config sync lands.
- Affected files: `docs/deal-engine/k-e6-*`, `web/src/lib/channelPartner/**`, `web/src/lib/forms/submit.ts`

### 2026-09-18 — K-0 shadow `gate.send_safety` before Mailgun
- Context: Desk GO to wire TypeSafe Jev send safety at Konative canary batch creation and canary→sending without merging campaign send automation.
- Decision: Add `@/lib/jev/*` gate client + `@/lib/outreach/campaign/batchLifecycle` call sites; env `KONATIVE_JEV_SEND_GATE=shadow|steer|off`; auth via `TYPESAFE_API_KEY` (GSM `typesafe-jev-api-key`); optional Baton invoke URL; JSONL receipts `konative.jev-send-safety-receipt.v1`.
- Why: Fail-closed judgment layer in front of deterministic suppression/policy; matches signed TypeSafe decision map first fork.
- Tradeoffs: Live NTIA script requires TypeSafe key when gate is shadow; dry-run defaults gate off unless env explicitly set.
- Affected files: `web/src/lib/jev/**`, `web/src/lib/outreach/campaign/**`, `web/scripts/ntia-outreach-send.ts`, `web/docs/outreach/send-safety-gate-k0.md`

### 2026-12-14 — K-09 one Twenty suppression source
- Context: The shared check filtered Person `outreachStatus` on DNC and BOUNCED, which are not values in the live Twenty enum, and it did not read unmailable people or the July 2026 bulk cohort.
- Decision: One read-only Twenty source: `doNotContact`, `OPTED_OUT`, `QUEUED`, `mailable = false`, and notes titled `konative-suppression:july-2026-bulk` (TOL-3553). K-10 (`evaluateInquiryAutoReply`, flag off, no send), K-11 (newsletter confirmation), and K-12 (`ntia-outreach-send.ts`, live only when `KONATIVE_CAMPAIGN_SEND_ENABLED=true`) call `assertNotSuppressed` before Mailgun. Fail closed.
- Why: A filter the API rejects blocks every later send, including newsletter confirmation. The July cohort stays in the same workspace instead of a second list.
- Tradeoffs: `QUEUED` is now blocked at send time (21 legacy records). The July note title is empty until those recipients are marked. `mailable = false` is the bounce signal because message `deliveryStatus = BOUNCED` is unused.
- Affected files: `web/src/lib/outreach/suppression.ts`, `web/src/lib/forms/autoReply.ts`, `web/src/app/(frontend)/api/contact/route.ts`, `web/src/lib/newsletter/suppression.ts`

### 2026-12-24 — KON-6: scripts and queue ingest routes write through `DATABASE_URI`
- Context: `web/src` was off the Supabase client, but 20 files under `web/scripts` were not, and two live routes (`/api/v1/queue/ingest`, `/api/ingest-canada-queue`) bundle that code. The guard test only scanned `web/src`.
- Decision: One helper, `web/scripts/lib/intel-db.ts`, on the site's own Postgres pool. Remove `@supabase/supabase-js` and every Supabase variable the image, boot loader, provisioning script and `signal-agent.yml` supplied. Extend `singleDatastoreGuard.test.ts` to all of them.
- Why: One database, one connection setting, one code path. Postgres coerces JSON to column types (`json_populate_recordset`), as the retired REST layer did, so row shapes did not change.
- Tradeoffs: Writes are all-or-nothing and failures exit non-zero, where scripts used to log and continue. `signal-agent.yml` needs a `DATABASE_URI` repository secret. The scripts write the live tables' column names, not the `web/db/migrations` ones.
- Affected files: `web/scripts/**`, `web/src/app/(frontend)/api/v1/queue/ingest/route.ts`, `web/docker/phase-secrets.mjs`, `.github/workflows/signal-agent.yml`

### 2026-12-29 — KON-79 scheduled EIA-860M load
- Context: `generation_pipeline` was reloaded by hand. eia.gov refuses some scripted clients with a 403.
- Decision: `GET /api/ingest-eia860m` and the seed script share `web/scripts/lib/eia860m-load.ts`: eia.gov first, then the Zenodo archive "PUDL Raw EIA Form 860M" by HTTP range requests. `data_sources.notes` records `workbook_month` and source; an older month is never loaded. Rows and month are written in one transaction.
- Why: No proxy or impersonation around the 403, and no stale mirror may replace newer data.
- Tradeoffs: Zenodo publishes later than EIA. Loading an older workbook on purpose now means first lowering `workbook_month` in `data_sources.notes`.
- Affected files: `web/scripts/lib/{eia860m,eia860m-load,zip-range,intel-db}.ts`, `web/src/app/(frontend)/api/ingest-eia860m/route.ts`, `web/scripts/scheduler/jobs.ts`
