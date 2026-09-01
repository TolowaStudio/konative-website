# BrowserOS Neo evidence receipt — Konative tribal broadband roster

Observed: **2026-08-31**. Mode: read-only public research. No Twenty writes, no
outreach, no form submissions, no authentication, no cookie-consent clicks, no
webmail/login/bill-pay use.

## MCP operations

| Operation | Namespace / tool | Arguments / target | Result |
| --- | --- | --- | --- |
| Discover schema | `GetDynamicTools` `browseros-neo` / `tabs` | — | Schema returned |
| First gate | `CallDynamicTool` `browseros-neo` / `tabs` | `{ "action": "list" }` | Succeeded. User tabs 1–8 left untouched |
| Name session | `name_session` | `tribal roster research` / `research` | Renamed from `cursor/cozy-tiger` |
| New research tab | `tabs` `action=new` `background=true` | Federal Register search | Page 21 |
| Navigate | `navigate` | FR API JSON for Indian Entities notices | Page 21: current notice is **2026-01899** |
| New research tab | `tabs` `action=new` | Known 2025-01-08 URL from the seed queue | Page 25: **wrong document** (FDA 2024-31524) |
| New research tab | `tabs` `action=new` | NTIA TBCP program page | Page 26 |
| New research tab | `tabs` `action=new` | BIA Tribal Leaders Directory | Page 27 |
| Read | `read` | Pages 21, 26, 27 | Official 575 count + current FR URL |
| Navigate | `navigate` | Correct FR HTML 2026-01899 | Page 25 reused |
| New research tab | `tabs` `action=new` | FR document JSON 2026-01899 | Page 38 |
| New research tab | `tabs` `action=new` | NTIA award recipients | Page 39 |
| Evaluate | `evaluate` | Pages 25, 38, 39 | 575 abstract; 577 listing rows; 251 NTIA orgs |
| Navigate | `navigate` | FR raw text 2026-01899 | Page 21 |
| Wait | `wait` `for=text` | `Absentee-Shawnee` | Matched |
| Evaluate | `evaluate` | Page 21 raw text header | DATES / 575 / Lumbee addition |
| New research tabs | `tabs` `action=new` | NTUA, TOUA, Hopi, Yakama Nation Networks, Lummi Nation Connect | Pages 45, 47, 48, 50, 51 |
| Wait | `wait` | NTUA `ntua.com` | Timed out; no contacts invented |
| Navigate / read | `navigate` `read` | TOUA `/contact/`, Hopi `.com`, YNN homepage, Lummi `/contact/` | Role mailboxes/phones recorded; Lummi `/contact/` 404 |

`run` was attempted once and returned MCP `-32600` (output schema / structured
content). Granular `tabs` / `navigate` / `read` / `evaluate` / `wait` were used
instead. First-party `WebSearch` and `WebFetch` were **not** used.

User-owned tabs (newtab, settings, password manager, extensions, Chrome Web
Store, control.tolowastudio.com, defending.katrina.rocks/health) were not
disturbed, closed, or used for form submission.

## Official sources

| Source | ID / date | URL | Count |
| --- | --- | --- | --- |
| Federal Register notice | **2026-01899**, published **2026-01-30**, citation **91 FR 4102** | https://www.federalregister.gov/documents/2026/01/30/2026-01899/indian-entities-recognized-by-and-eligible-to-receive-services-from-the-united-states-bureau-of | Abstract: **575** Tribal entities |
| FR DATES field | Updated from 2024-12-11 (**89 FR 99899**, 574 entities) | Same JSON `dates` | Prior list 574; Lumbee added with service conditions |
| GovInfo PDF | FR-2026-01-30 | https://www.govinfo.gov/content/pkg/FR-2026-01-30/pdf/2026-01899.pdf | Same notice |
| BIA Tribal Leaders Directory | As of **1/30/2026** | https://www.bia.gov/service/tribal-leaders-directory | **575** Federally Recognized Tribes |
| NTIA TBCP Award Recipients | Observed 2026-08-31 | https://broadbandusa.ntia.gov/funding-programs/tribal-broadband-connectivity/award-recipients | **251** unique organizations |

## Roster vs contact enrichment

| Metric | Count | Complete? |
| --- | --- | --- |
| Official federally recognized tribes | 575 | Official count yes; parsed canonical names **no** (573 + 4 See-aliases = 577 listing rows; 2-entity gap queued) |
| NTIA TBCP unique award-listed orgs | 251 | Listing yes |
| Contact-enriched organizations | 16 | **No** |
| Public role mailboxes | 2 (`info@hopitelecom.com`, `TOUAwebsiteinfo@hq.toua.net`) | Partial |
| Public phones | 4 (Hopi, TOUA, Yakama Nation Networks, NTUA) | Partial |
| Named persons copied | 0 | Intentional |
| Remaining NTIA contact queue | 238 | Deterministic, utility/telecom first |
| `campaign_ready` | 0 | Unchanged |

## Unresolved gaps

1. Two-entity gap: official 575 vs 573 canonical parsed listing rows after removing 4 See-aliases.
2. NTUA homepage later rendered with public phone 1-800-528-5011; `/contact-us.html` was not opened.
3. Lummi Nation Connect `/contact/` returned Not Found; homepage remains the contact path.
4. NTIA Native Entities Grant Program page not fetched this pass.
5. BIA directory CSV not downloaded (personal-leader-data risk / terms review still queued).
6. 238 NTIA-listed organizations still lack a verified public contact path.
7. 564 official-count tribes (575 − 11 contact-enriched FR tribes) still lack contact enrichment.

## Research tabs created this session

Pages 21, 25, 26, 27, 38, 39, 45, 47, 48, 50, 51. Close only these if still open.
Do not close user tabs 1–8.
