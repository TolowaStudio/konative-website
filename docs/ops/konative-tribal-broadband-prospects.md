# Public-source tribal broadband prospects

This is an organization-level, source-cited research dataset. It is **not** a
mailable audience. `campaign_ready` remains **0**.

## Coverage (honest split)

| Layer | Status | Count |
| --- | --- | --- |
| Official federally recognized tribes (FR 2026-01899 / BIA as of 2026-01-30) | Published official count | **575** |
| Machine-checkable FR listing rows | Acquired via BrowserOS Neo | 577 rows (4 See-alias cross-references; 573 canonical parsed names) |
| Full-roster completeness | **Incomplete** | Do not invent two names to close the 573 vs 575 gap |
| NTIA TBCP unique award-listed organizations | Listing acquired | 251 |
| Contact-enriched organizations | Partial | 16 |
| Public role mailboxes | Partial | 2 |
| Public phones | Partial | 4 |
| Named persons | None copied | 0 |
| Remaining NTIA contact-enrichment queue | Deterministic | 238 |
| `campaign_ready` | Blocked | 0 |

The official roster is **not** “complete as 575 parsed names.” The notice and the
BIA Tribal Leaders Directory both state **575** entities as of **2026-01-30**.
The HTML listing parse produced 577 rows; four are `See` aliases. A two-entity
gap versus 575 is unresolved and queued against the GovInfo PDF/raw text.

Contact enrichment is separately incomplete. Priority remaining work is the
NTIA-listed utility/telecom, consortium, and economic-development organizations
that still lack a verified public contact path.

## Official sources (2026-08-31)

- Federal Register notice **2026-01899**, **91 FR 4102**, published **2026-01-30**:
  [Indian Entities Recognized…](https://www.federalregister.gov/documents/2026/01/30/2026-01899/indian-entities-recognized-by-and-eligible-to-receive-services-from-the-united-states-bureau-of)
  ([PDF](https://www.govinfo.gov/content/pkg/FR-2026-01-30/pdf/2026-01899.pdf),
  [JSON](https://www.federalregister.gov/api/v1/documents/2026-01899.json)).
  DATES field: updated from the **2024-12-11** notice (**89 FR 99899**, 574 entities).
  Adds the Lumbee Tribe of North Carolina after Pub. L. 119-60, with stated
  service-eligibility conditions.
- [BIA Tribal Leaders Directory](https://www.bia.gov/service/tribal-leaders-directory):
  “There are 575 Federally Recognized Tribes as of 1/30/2026.”
- [NTIA TBCP Award Recipients](https://broadbandusa.ntia.gov/funding-programs/tribal-broadband-connectivity/award-recipients)

The 2025-01-08 URL previously queued as the current list was the wrong document
(`2024-31524` is an FDA tissue-donor notice). It is not the Indian Entities list.

## BrowserOS Neo correction

Cursor **did** have live web capability in this session via the `browseros-neo`
MCP namespace (`tabs` list/new, `navigate`, `read`, `evaluate`, `wait`). The
prior worker used first-party `WebFetch`, saw a rejection, and stopped. That was
a tooling-choice error, not missing web access.

## Files

- `config/konative-federal-indian-entities-2026-01899.json` — keyed FR listing
- `config/konative-ntia-tbcp-awardees-observed-2026-08-31.json` — NTIA unique orgs
- `config/konative-tribal-broadband-prospects-v0.1.0.json` — contact-enriched records + remaining queue
- `docs/ops/konative-browseros-tribal-enrichment-receipt.md` — MCP evidence receipt
- `config/konative-first-contact-research-dossier-2026-08-31.json` — first 25 remaining-queue research dossier (`campaign_ready` still 0)
- `docs/ops/2026-08-31-konative-first-contact-research-dossier.md` — readable dossier
- `docs/ops/konative-browseros-priority-dossier-receipt.md` — BrowserOS evidence receipt for the dossier pass

```bash
node scripts/konative-tribal-broadband-prospects.mjs \
  --output-dir /absolute/private/output/path
```

```bash
node --test scripts/test-konative-tribal-broadband-prospects.mjs
```

Do not harvest personal emails. Do not write Twenty. Do not send outreach.
