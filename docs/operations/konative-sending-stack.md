# Konative sending stack (Listmonk + SES on gokonative.com)

KON-53 moves Konative bulk sending off Railway and completes AWS SES for
**gokonative.com** (Listmonk SMTP, SPF/DKIM/DMARC, production access, segment
load, Railway teardown after proof).

## Current state (verified 2026-12-13, builder host)

| Piece | State |
|-------|--------|
| Listmonk app | Still on Railway `tolowa-n8n/listmonk` (PG backups in motion-control). DNS `listmonk.tolowastudio.com` → Contabo (`vmi3816879`) returns **HTTP 404 via Caddy** — hostname aimed at fleet, app not serving yet. |
| gokonative.com DNS (live Bunny) | Root SPF includes `amazonses.com` + M365; `mail.gokonative.com` SPF includes `amazonses.com`; DMARC `p=none`. **No SES Easy DKIM CNAMEs** published. |
| gokonative.com in `tolowa-dns` | **Not codified** in `dnsconfig.js` / `lib/live.js` yet (Muse: TS child). |
| AWS SES identity | Not verified in DNS; tokens not recorded in `config/gokonative-ses-sending.json`. |
| Segments / test send | Not loaded; `sesProductionAccess.status` is `pending_verification` in config (update `status`, `requestedAt`, and `caseId` once AWS Support case is verified). |

Site transactional mail stays on **Brevo** (`konative.com`) — see
[email-authentication.md](./email-authentication.md). Bulk / campaign mail uses
**gokonative.com** only.

## DNS gate (read-only)

```bash
node scripts/gokonative-email-auth-check.mjs
```

Exit **3** today: SPF/DMARC publish, but Listmonk is blocked until three SES Easy
DKIM tokens are copied into `config/gokonative-ses-sending.json` and matching
CNAMEs are live (via `tolowa-dns`).

## SES + DNS (human / Muse)

1. In AWS SES (account confirmed 2026-12-13), create **domain identity**
   `gokonative.com` with Easy DKIM in `us-east-1` (match `config` `sesRegion`).
2. Copy the three token hostnames into `config/gokonative-ses-sending.json`
   → `easyDkimTokens`.
3. Add the same CNAMEs in **`tolowa-dns`** (Bunny push), then re-run the auth check → exit 0.
4. Request **production access** (out of sandbox). Record `status`, `requestedAt`,
   and `caseId` under `sesProductionAccess` in the config file (no secrets).
5. Configure Listmonk SMTP using Phase secret `aws-ses-smtp-listmonk`; From
   `Konative <dispatch@gokonative.com>` (see config `listmonk.fromAddress`).

## Listmonk on fleet (Muse / TS)

Railway is deprecated; target pattern matches other Contabo services (Caddy edge,
Phase secrets, PG backup on fleet or migrated DB).

1. Restore Listmonk on Contabo behind `listmonk.tolowastudio.com` (currently 404).
2. Migrate Postgres from Railway `listmonk-pg` (B2 prefix
   `postgres/listmonk/listmonk-pg/`) with lists/segments intact.
3. Point SMTP at SES as above; send **one** internal test to a fleet inbox; verify
   `Authentication-Results` shows DMARC pass for `@gokonative.com`.
4. Decommission Railway `tolowa-n8n/listmonk` after 48h successful fleet operation.

## Tribal broadband segment (KON-56)

Prime Twenty segment: **228** companies with `tribalCategory = BROADBAND`, **925** people with
primary email, **207** companies with at least one linked person (exclude the **21** with none).
Load target: Listmonk list **#3** `Konative — Tribal Broadband (Twenty segment)` on
`https://listmonk.tolowastudio.com` (Phase `listmonk-api-user`; ignore stale Railway `base_url`).

```bash
python3 scripts/twenty/konative_campaign_check.py
node scripts/konative-tribal-broadband-segment-loader.mjs check
node scripts/konative-tribal-broadband-segment-loader.mjs load \
  --output-dir /absolute/private/kon-56-out \
  --run-neverbounce --apply   # after send gate; writes tier report + idempotent import
```

Twenty token: Phase `motion-twenty-crm-api-token` via `motion-secret` (not `gcloud` GSM).
Suppression: shared KON-47 check before import. Tier **C** rows never enter the manifest.

## Segment load (this repo)

Export allowed subscribers outside the repo (never commit PII). Manifest shape:

```json
[
  { "email": "user@example.com", "name": "Name", "listSlug": "konative-segment-a", "attribs": { "segment": "A" } }
]
```

Dry-run (default):

```bash
export LISTMONK_URL="https://listmonk.tolowastudio.com"
# LISTMONK_USER / LISTMONK_PASSWORD from Phase listmonk-api-user — operator host only
node scripts/listmonk-segment-sync.mjs --manifest /absolute/private/manifest.json
```

Apply only after Jeramey send gate:

```bash
node scripts/listmonk-segment-sync.mjs --manifest /absolute/private/manifest.json --apply
```

Warm-path / campaign cohort tools (`scripts/konative-warm-path-inventory.mjs`,
`scripts/konative-crm-campaign-audit.mjs`) remain the source of **who** may be
exported; this script only uploads an already-approved manifest.

## Tests

```bash
node --test scripts/test-gokonative-email-auth-check.mjs
node --test scripts/test-gokonative-ses-sending-config.mjs
node --test scripts/test-listmonk-segment-sync.mjs
```

## Related

- [email-authentication.md](./email-authentication.md) — `konative.com` transactional senders
- `docs/ops/konative-crm-campaign-audit.md` — Twenty cohort gate before any load