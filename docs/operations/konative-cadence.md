# Konative send cadence and morning pulse (KON-64)

Two n8n workflows on `n8n.tolowastudio.com`, built from `scripts/n8n/konative-cadence-lib.mjs`
against listmonk at `https://lists.gokonative.com`.

| Workflow | Id | State |
|---|---|---|
| Konative daily send cadence (KON-64, inactive until KON-62) | `8RmeFuJwQYNlBE4P` | **inactive**; KON-62 activates it |
| Konative morning pulse (KON-64) | `bVkJCHQmY6V9XLmI` | active, 07:00 Pacific |

Edit the library, run the builder, then the deploy script (its header has the command).
The JSON in `n8n/` is generated; CI fails when it is stale. Do not edit it in n8n. It holds a
placeholder for the alert topic: the deploy script fills it from n8n, and the topic must never be
committed to this public repository. The deploy refuses to change an active send workflow; after
KON-62 use `--pulse-only`, or deactivate it first. `--pulse-only` never changes the shared listmonk
login: to change that password, deactivate the sender, run the full deploy, and activate it again.

To prove the live build without sending, run `scripts/n8n/verify-konative-cadence-on-n8n.mjs`.

## What a slot does

Tue, Wed, Thu at 08, 09, 10 and 11 Pacific:

1. Reads listmonk (lists, subscribers, campaigns, bounces) and Twenty opt-outs. If any read is
   incomplete, nothing is sent and an alert goes out. That includes a bounce read holding fewer rows
   for a campaign than the campaign itself counts. Never read bounces with `per_page=all`: listmonk
   v5.1.0 and earlier answer it with no rows.
2. Copies opt-outs onto List 3, so an unsubscribe from one batch holds everywhere.
3. Checks the guardrail: bounces at 2% or complaints at 0.1% of a send day skip the rest of that
   day and the next send day, then hold one phase lower for a week.
4. Picks the batch: seed list first (3 seed days), then Tier A 20→40/day, 60/day, 100/day. Tier B
   is at most 20% of a batch, Tier C never goes, at most two contacts per company.
5. Creates a list `KON-CADENCE T1 <date> s<slot>`, adds the batch, checks that the list holds
   exactly those people, creates the campaign and starts it. A batch list whose campaign went out
   is the record of who was mailed: never delete one. A list whose campaign never started raises
   an `abandoned-batch` alert and its contacts stay eligible; delete the leftover draft rather
   than starting it. A campaign that is scheduled, running or paused with nothing sent holds its
   contacts (seeds too) without counting as mailed; left like that past its day it raises a
   `stuck-batch` alert. Cancel it to release them.

Alerts and the pulse go to the fleet ntfy topic. The pulse notifies only when the last 24 hours had
a send, bounce, complaint, reply or Kit signup, when the guardrail is paused, or when the reply or
Kit read failed.

## Needed before activating (KON-62)

- One **draft** campaign tagged `cadence-master` with the approved Touch 1 copy, plain text, the
  unsubscribe link (`{{ UnsubscribeURL }}`) and the East Wenatchee address. Point it at the TEST
  list. Without it nothing sends.
- A list tagged `cadence-seed` holding the seed addresses. Without it the ramp cannot start.
- SES bounce and complaint events reaching listmonk (KON-53). The guardrail only sees what
  listmonk records. Any `X-SES-CONFIGURATION-SET` header goes on the master; batches copy it.
- Approval of the first send, which is Jeramey's decision.

## Not covered

- Touches 2 and 3: there is no approved copy or spacing rule, so the cadence sends Touch 1 only.
- "Responded" counts reply notes in Twenty. Nothing writes them yet (KON-57), and the pulse says so.
- Kit signups need an API key for the Konative Kit account (`konative@tolowa.net`). Put it in
  Phase as `KONATIVE_KIT_API_KEY` and rerun the deploy script with it set:

  ```bash
  motion-secret run motion-n8n-api-key N8N_API_KEY -- \
  motion-secret run KONATIVE_KIT_API_KEY KONATIVE_KIT_API_KEY -- \
    node scripts/n8n/deploy-konative-cadence-workflows.mjs
  ```

  The pulse refuses a key that belongs to any other Kit account.

## Stop or undo

Deactivate either workflow in n8n. Deleting both workflows and the credential
`Konative listmonk API (lists.gokonative.com)` removes the build.
