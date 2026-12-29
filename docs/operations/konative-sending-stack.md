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

- **Host:** `--apply` needs `LISTMONK_URL`, `LISTMONK_USER` and `LISTMONK_PASSWORD`, all
  three; there is no default. A dry run with none of them set reads the estate instance. The
  receipt names the host. The `base_url` in Phase `listmonk-api-user` is ignored.
- **List:** List 3 must have the `listName` in `config/konative-tribal-broadband-listmonk.json`,
  or the load stops before it reads contacts or pays for verification.
- **API user:** needs `subscribers:get_all` and `lists:manage_all` (or super admin), plus
  `subscribers:manage` and `subscribers:import`. With less, Listmonk hides opt-outs on other
  lists.
- **Who is left out:** anyone the shared Twenty suppression check blocks (K-09), Tier C
  (including malformed addresses), and anyone blocklisted, disabled or unsubscribed in
  Listmonk. Opt-outs match on the address and on the Twenty person id.
- **What an opt-out covers:** leaving any list in this Listmonk means no Konative email. That
  rule is agent-proposed and lives only in `scripts/konative-opt-out-rule.mjs`.
- **Opt-outs already on List 3:** the load unsubscribes them, before the import and again
  after it. `optOutsOnList` in the receipt has the count and `listmonk-unsubscribed.jsonl`
  the addresses (`applied: false` lines are from dry runs). Listmonk then treats them as
  opted out: clearing the flag in Twenty does not bring them back.
- **Before every campaign:** run the real load above the same day (without `--run-neverbounce`
  it would put Tier A back to B). An opt-out recorded in Twenty only
  reaches Listmonk when a load runs. Do not send to List 3 after a load that failed.
- **Read-back:** `--apply` exits non-zero unless the mailable members of List 3 are exactly
  the loaded addresses. `load-receipt.json` has the counts; `read-back-diff.json` lists the
  missing and unexpected addresses. The loader does not remove a stale row that never opted
  out: remove it from List 3 in Listmonk, then run again.
- **Verification results** are saved one by one in `verification-results.jsonl` and reused for
  7 days, so keep the same `--output-dir` when you re-run.
- **Private files:** `--output-dir` may not be inside any Git repository. It is created if it
  does not exist.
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
