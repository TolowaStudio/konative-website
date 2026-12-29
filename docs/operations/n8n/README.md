# Konative n8n intake deployment

`konative-twenty-intake.workflow.json` is a copy of the live workflow
`wicMzDaIXPvDp5yR` on `n8n.tolowastudio.com`. Change the live workflow and this
file together.

One booking makes one follow-up task (KON-87): the task title ends with the
intake id (`[cal-<booking uid>]`, or the Sanity id for forms), and `Find Task`
looks that title up before `Create Task`. Renaming a task in Twenty lets a later
retry of the same intake create another.

Repo check: `node scripts/test-konative-intake-workflow-contract.mjs` from the
repo root.

## Credentials

The workflow reads no environment variables. It uses two n8n header-auth
credentials: the intake webhook token and the Twenty API token. A new n8n
instance needs both before activation.

## Required Cloud Run environment variables

- `TWENTY_INTAKE_WEBHOOK_URL=https://<n8n-host>/webhook/konative-intake`
- `TWENTY_INTAKE_WEBHOOK_TOKEN=<same value as the webhook credential>`
- `CRM_WEBHOOK_REQUIRED=true`

## Checking a change

1. Send one labeled TEST envelope twice to the webhook.
2. Confirm one company, person, opportunity and task in Twenty.
3. Delete the TEST records.

This workflow performs inbound CRM intake only. It does not send email, enroll
contacts in a sequence, or change approval status to `Approved for outreach`.
