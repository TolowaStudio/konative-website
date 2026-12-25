# Konative sending stack (Listmonk on ventures + SES on gokonative.com)

KON-53 moves Listmonk from **contabo-estate** to the **ventures box** and makes
it the Konative campaign sender via Amazon SES. The estate box is BCDR-critical;
the sender must be off it before any segment load or warmup. Railway is dead
(old URL returns 404) — nothing to migrate from there. Machine work (restore,
reverse proxy, DNS) is Muse's; this repo holds the contract and its tests.

Machine-readable contract: `config/gokonative-ses-sending.json`, enforced by
`assertKon53SendingContract` (CI: `scripts/test-gokonative-ses-sending-config.mjs`).

## State (verified 2026-12-14)

| Piece | State |
|-------|--------|
| Listmonk | Live on contabo-estate at `listmonk.tolowastudio.com` (container `apps-listmonk-1`, up since Dec 5). List 3 "Konative — Tribal Broadband" intact (0 subscribers), TEST list and test campaigns preserved, DB in estate's shared Postgres. |
| SES | Live, production-approved, 50,000/day, **us-east-2**. Not a blocker. |
| SMTP | `email-smtp.us-east-2.amazonaws.com:587`, STARTTLS, sole enabled server, From `Jake Rivers <jake@gokonative.com>`. Credential: Phase `aws-ses-smtp-listmonk`. |
| DMARC | `p=none` today; move to `p=quarantine` at the end of a clean warmup (KON-62). |
| Ventures public URL | Not yet created. `listmonk.publicUrl` is `null` and `migrationStatus` is `pending_cutover` until cutover. |

## Cutover sequence (Muse / ops; must finish before the first campaign send)

1. Dump the estate Listmonk DB; restore on ventures (lists, campaigns, settings,
   `muse-api` user carry over — never a fresh start). Confirm List 3 and TEST read
   back with their estate counts.
2. Put DNS + reverse proxy in place for the ventures public URL. Confirm HTTP 200
   locally on ventures and at the public URL.
3. Repoint `app.root_url` and the stored API credential `base_url` (still the dead
   Railway URL) to the ventures public URL.
4. Confirm SES SMTP settings carried over; SES is the sole enabled server.
5. Set `listmonk.publicUrl` and `migrationStatus: "cutover_complete"` in the config
   (the contract test then requires an https URL that is not the estate hostname).
6. Keep `listmonk.tolowastudio.com` resolving by redirect or proxy to ventures for
   the campaign's life **+ 30 days**, so no unsubscribe/root_url link breaks.

## SES event publishing (before send 1)

Bounce, complaint and delivery events must reach Listmonk:

1. SES configuration set `konative-listmonk` with an SNS event destination for
   BOUNCE, COMPLAINT and DELIVERY → SNS topic `konative-ses-events` (us-east-2).
2. Subscribe `https://<ventures public URL>/webhooks/service/ses` to the topic and
   confirm the subscription; enable SES bounce handling in Listmonk settings.
3. Attach the configuration set to the SES SMTP sends (header
   `X-SES-CONFIGURATION-SET: konative-listmonk`).
4. Demonstrate with a test event: `buildSesTestEvent()` in
   `scripts/gokonative-ses-sending-config.mjs` produces payloads for each type;
   confirm the bounce/complaint lands in Listmonk's bounce list.

## Proof before decommission

- One consumer-proof test send through SES to Jeramey only, from the ventures
  instance; `Authentication-Results` shows DKIM/SPF/DMARC pass for `@gokonative.com`.
- Only then decommission `apps-listmonk-1` on contabo-estate.

## DNS gate (read-only)

```bash
node scripts/gokonative-email-auth-check.mjs
```

Exits non-zero until the SES Easy DKIM tokens are in `easyDkimTokens` and the CNAMEs
are live (via `tolowa-dns`).

## Tribal broadband segment load (KON-56)

Loads the Twenty `tribalCategory = BROADBAND` segment (228 companies, 925 people with a
primary email; the 21 companies with no linked people are left out) into List 3. It only
loads contacts; it never sends.

```bash
node scripts/konative-tribal-broadband-segment-loader.mjs check
# Dry run: imports nothing.
node scripts/konative-tribal-broadband-segment-loader.mjs load \
  --output-dir /absolute/private/kon-56-out
# Real load. --run-neverbounce spends one NeverBounce credit per address.
node scripts/konative-tribal-broadband-segment-loader.mjs load \
  --output-dir /absolute/private/kon-56-out --run-neverbounce --apply
```

- **Host:** the default is `https://listmonk.tolowastudio.com` (estate). After the cutover
  above, set `LISTMONK_URL`, `LISTMONK_USER` and `LISTMONK_PASSWORD` for the ventures
  instance. The `base_url` in Phase `listmonk-api-user` is ignored.
- **Who is left out:** anyone the shared Twenty suppression check blocks (K-09), Tier C, and
  anyone already unsubscribed from List 3, blocklisted or disabled in Listmonk. Without
  that last rule a re-import would set them back to `confirmed`.
- **Read-back:** `--apply` exits non-zero unless the mailable members of List 3 are exactly
  the loaded addresses. `load-receipt.json` has the counts; `read-back-diff.json` lists the
  missing and unexpected addresses. The loader never removes an unexpected one: remove it
  from List 3 in Listmonk, then run again.
- **Tiers** are in the subscriber attribute `tier`. Without `--run-neverbounce` nobody is
  Tier A.

## Out of scope here

The KON-56 live load and the KON-62 warmup/launch are both blocked on this migration. Site transactional mail stays on Brevo (`konative.com`) —
see [email-authentication.md](./email-authentication.md).

## Tests

```bash
node --test scripts/test-gokonative-email-auth-check.mjs
node --test scripts/test-gokonative-ses-sending-config.mjs
node --test scripts/test-listmonk-segment-sync.mjs
node --test scripts/test-konative-tribal-broadband-segment-loader.mjs
```
