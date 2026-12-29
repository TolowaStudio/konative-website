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

## Bounce/complaint handling: SES suppression sync (KON-53, live 2026-12-29)

No SNS. SES already suppresses hard bounces and complaints account-wide
(BOUNCE and COMPLAINT both on), so Listmonk learns about them by reading the
SES account suppression list on an hourly timer on contabo-ventures:

- Unit: `konative-ses-suppression-sync.timer` / `.service` (systemd, hourly,
  `Persistent=true`), running
  `/usr/local/lib/tolowa/konative-ses-suppression-sync.py` as `jerameyjames`.
  It runs at minute 17 (plus up to 2 minutes of jitter), and a failed Phase read
  is retried twice.
- Source: `ops/contabo-ventures/`. Install: copy the `.py` to
  `/usr/local/lib/tolowa/`, the two units to `/etc/systemd/system/`, then
  `sudo systemctl daemon-reload && sudo systemctl restart konative-ses-suppression-sync.timer`.
- Job: `ListSuppressedDestinations` (SES v2, us-east-2); for each suppressed
  address, find the Listmonk subscriber with that email and blocklist it
  (`PUT /api/subscribers/blocklist` against `http://127.0.0.1:9000`).
  The journal logs counts only
  (`suppressed=N matched=M blocklisted=K already_blocklisted=A errors=E`),
  never addresses.
- Credentials are fetched from Phase at run time (app `shop`, Production):
  `AWS-MUSE-SES-ACCESS-KEY-ID`, `AWS-MUSE-SES-SECRET-ACCESS-KEY`,
  `LISTMONK-API-USER`. Nothing secret is in this repo or in the unit files.
  The SES credential can list and add suppressed destinations but cannot
  delete them (`DeleteSuppressedDestination` returns 403) — removing a
  suppression entry needs a credential with that permission.
- Check it: `systemctl list-timers konative-ses-suppression-sync.timer` and
  `journalctl -u konative-ses-suppression-sync.service` on contabo-ventures.
- Rollback: `sudo systemctl disable --now konative-ses-suppression-sync.timer`;
  re-enable a wrongly blocklisted subscriber in Listmonk.
- Proven 2026-12-29: a throwaway test address placed on TEST list 5 and in
  the SES suppression list was blocklisted by a service run
  (`suppressed=2 matched=1 blocklisted=1 errors=0`, exit 0); the test
  subscriber was then deleted and list counts returned to 4 / 363 / 1 / 1.
  SES rejects `bounce@simulator.amazonses.com` for the suppression list
  (400 invalid), so the simulator address cannot be used for this proof.
- The old estate container `apps-listmonk-1` was stopped (not removed) on
  2026-12-29; `listmonk.tolowastudio.com` still answers 200 via the estate
  Caddy forward to ventures. Undo: `docker start apps-listmonk-1` on estate.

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

## Out of scope here

The subscriber segment loader is KON-56 and the warmup/launch is KON-62; both are
blocked on this migration. Site transactional mail stays on Brevo (`konative.com`) —
see [email-authentication.md](./email-authentication.md).

## Tests

```bash
node --test scripts/test-gokonative-email-auth-check.mjs
node --test scripts/test-gokonative-ses-sending-config.mjs
```
