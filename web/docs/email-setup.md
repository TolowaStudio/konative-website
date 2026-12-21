# Transactional email setup for form submissions

## Current provider: Brevo

`web/src/lib/forms/submit.ts` and `/api/cal/webhook` send transactional notifications (form submission and booking alerts) via **Brevo** (`POST /v3/smtp/email`).

## Setup steps

1. Use the Konative Brevo account with `konative.com` authenticated (DKIM `brevo1` / `brevo2`).
2. Confirm `dispatch@konative.com` (or your chosen from address) is an allowed sender in Brevo.
3. Create or reuse an API key with transactional send permission.
4. Set secrets:
   - **Production:** GCP Secret Manager → Cloud Run at deploy (`konative-BREVO_API_KEY`, `konative-BREVO_FROM`, `konative-BREVO_TO` via `.github/workflows/deploy-cloud-run.yml`). Seed values before the first post-migration deploy (API key from fleet `brevo-api-key`; from/to can mirror former `konative-RESEND_*` with from updated to the Brevo-verified sender).
   - **Local dev:** `web/.env.local`:
     - `BREVO_API_KEY`
     - `BREVO_FROM` (example: `Konative <dispatch@konative.com>`)
     - `BREVO_TO` (notification recipient)

## Bulk / campaign email

The newsletter (The Konative Briefing) uses Kit, form `10232167`. Ghost sends no newsletter. Outreach scripts use Mailgun or Cloudflare Email — not this Brevo path.

## Historical note

Site forms previously used Resend (`RESEND_*` env vars). Resend account teardown is tracked separately (TS-4969).