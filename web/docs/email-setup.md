# Transactional email setup for form submissions

## Current provider: Brevo

`web/src/lib/forms/submit.ts` sends transactional notifications (form submission alerts and optional confirmations) via the **Brevo** SMTP API (`https://api.brevo.com/v3/smtp/email`).

## Setup steps

1. Use the Konative Brevo account with `konative.com` authenticated and a verified sender (production default: `dispatch@konative.com`).
2. Create or reuse a Brevo API key with transactional send permission.
3. Set secrets:
   - **Production:** GCP Secret Manager → Cloud Run at deploy (`konative-BREVO_API_KEY`, `konative-BREVO_FROM`, `konative-BREVO_TO` via `.github/workflows/deploy-cloud-run.yml`)
   - **Local dev:** `web/.env.local`:
     - `BREVO_API_KEY`
     - `BREVO_FROM` (example: `Konative <dispatch@konative.com>`)
     - `BREVO_TO` (internal notification recipient)

## Bulk / campaign email

Newsletter delivery uses **Ghost** on Railway. Outreach scripts use **Mailgun** (`web/src/lib/outreach/mailgun.ts`). Kit handles other marketing sends — not the Cloud Run site runtime.

## Historical note

Form notifications previously used **Resend** (`konative-RESEND_*` secrets). Resend is deprecated for Konative (Dec 2026); do not reintroduce `RESEND_*` wiring in deploy config or application code.