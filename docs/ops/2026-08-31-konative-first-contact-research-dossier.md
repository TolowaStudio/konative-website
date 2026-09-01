# Konative first-contact research dossier

Observed: **2026-08-31**. Mode: Tier 0 public research. This is **not** a
recipient list. `campaign_ready` remains **0**.

The 238-row `remaining_contact_queue` is unchanged. Already-enriched records
(16) were not re-selected. No Twenty, Linear, Notion, GitHub, Mailgun, or
public-site writes were performed.

## Scoring

Universe: `config/konative-tribal-broadband-prospects-v0.1.0.json`
`remaining_contact_queue` only.

```
total = kind_score + (ntia_rounds.length * 5) + infra_name_bonus
```

| Input | Value |
| --- | --- |
| `utility_telecom` | 100 |
| `consortium` | 80 |
| `economic_development_or_enterprise` | 60 |
| `state_native_entity` | 40 |
| `education_affiliate` | 20 |
| `tribe_or_tribal_government` | 10 |
| NTIA listed-round bonus | +5 per round in the NTIA unique-org file |
| Name bonus | +8 if the organization name matches `telecom\|telephone\|communications\|networks\|utility\|power\|broadband\|connect` |
| Tie-break | remaining-queue index, then `id` |

Result: **8** utility/telecom, **6** consortium, **11** economic-development
or enterprise. Saddleback ranks first because it is the only remaining
utility/telecom with both TBCP I and TBCP II listed.

## Organizations (25)

| Rank | Organization | Kind | High-signal public fact | Official contact path | Serviceability |
| --- | --- | --- | --- | --- | --- |
| 1 | Saddleback Communications | utility/telecom | NTIA TBCP II use-and-adoption for Salt River Pima-Maricopa; FCC 499 ILEC | FCC 499 customer inquiries **480-362-7150** | unverified |
| 2 | Cheyenne River Sioux Tribe Telephone Authority | utility/telecom | NTIA TBCP I use-and-adoption; FCC 499 ILEC | FCC 499 customer inquiries **605-964-2600** | unverified |
| 3 | Jicarilla Apache Nation Power Authority | utility/telecom | NTIA FTTH 1 Gbps/1 Gbps to 1,051 households (NM) | not observed (no 499 match) | unverified |
| 4 | Mescalero Apache Telecom, Inc. | utility/telecom | NTIA fiber/fixed wireless to 835 households; FCC 499 ILEC | FCC 499 customer inquiries **575-464-4039** | unverified |
| 5 | Metlakatla Power and Light | utility/telecom | NTIA FTTH 1 Gbps to 586 households (AK) | not observed (no 499 match) | unverified |
| 6 | Mohawk Networks, LLC | utility/telecom | NTIA 2.5 GHz / first-responder project; FCC 499 private service provider | FCC 499 customer inquiries **518-358-2105 Ext: 4** | unverified |
| 7 | Standing Rock Telecommunications, Inc. | utility/telecom | NTIA fixed wireless ~1,000 households; FCC 499 Cellular/PCS/SMR | FCC 499 customer inquiries **701-854-7098** | unverified |
| 8 | Yurok Telecommunications Corp. | utility/telecom | NTIA middle-mile fiber + last-mile wireless to 921 households (CA) | not observed (no 499 match) | unverified |
| 9 | Yukon-Kuskokwim Delta Tribal Broadband Consortium | consortium | NTIA Starlink to 1,405 homes across 9 villages | not observed | unverified |
| 10 | Ahtna Intertribal Resource Commission | consortium | NTIA planning + use-and-adoption for eight Ahtna-region governments | not observed | unverified |
| 11 | Alaska Federation of Natives | consortium | NTIA 73-entity use-and-adoption consortium | not observed | unverified |
| 12 | Inter-Tribal Council Inc. | consortium | NTIA Oklahoma fixed-wireless planning/deployment | not observed | unverified |
| 13 | Inter-Tribal Council of Nevada | consortium | NTIA 11-area middle/last-mile fiber and/or wireless | not observed | unverified |
| 14 | Southern California Tribal Chairmen's Association | consortium | NTIA mixed infrastructure + digital-equity award | not observed | unverified |
| 15 | Atautchikun, LLC | enterprise | NTIA TBCP II NANA-region use-and-adoption (Kotzebue) | not observed | unverified |
| 16 | Benhti Economic Development Corporation | enterprise | NTIA last-mile design for Minto and Manley Hot Springs | not observed | unverified |
| 17 | Bethel Native Corporation | enterprise | NTIA fiber to 2,129 households (Airraq Network EA) | not observed | unverified |
| 18 | California Rural Indian Health Board Inc. | enterprise | NTIA Fort Bidwell fiber planning | not observed | unverified |
| 19 | Calista Corporation | enterprise | NTIA Alaska Fiber Optic Project; 100 Gbps figure recorded as published, not verified | not observed | unverified |
| 20 | Choggiung Limited | enterprise | NTIA FTTH to 944 households (AK) | not observed | unverified |
| 21 | Doyon, Limited | enterprise | NTIA FTTH 1 Gbps/1 Gbps to 581 households | not observed | unverified |
| 22 | Huna Totem Corporation | enterprise | NTIA CPE/network upgrades + three years of subsidized service | not observed | unverified |
| 23 | Kawerak, Inc. | enterprise | NTIA Bering Strait studies + equipment for future projects | not observed | unverified |
| 24 | NANA Regional Corp., Inc. | enterprise | NTIA fiber to 1,379 households / 451 businesses / 212 CAIs | not observed | unverified |
| 25 | OSNI Ponca, LLC | enterprise | NTIA interconnection planning toward a future 1 Gbps network (NE) | not observed | unverified |

Machine-readable records, source URLs, talking points, and exclusions:
`config/konative-first-contact-research-dossier-2026-08-31.json`.

Internal talking points in that file are **not** send-ready copy.

## What this is not

- Not a mailable audience.
- Not a CRM update.
- Not proof that Konative can serve any of these organizations.
- Not consent, not a named person, not a direct email harvest.
- FCC 499 officer names and law-firm agent mailboxes were visible and were
  **not** copied into contact fields.
- BroadbandUSA Contact Us (`broadbandusa@ntia.gov`, 202-482-2048) is NTIA,
  not an awardee contact path.

## Known gaps

1. No official organization website observed for any of the 25.
2. No FCC 499 match for Jicarilla, Metlakatla, or Yurok Telecommunications.
3. 20 of 25 still lack an observed org switchboard, role inbox, or form.
4. NTIA pages often omit member-tribe names.
5. `remaining_contact_queue` remains 238.
6. `campaign_ready` remains 0.

## Validation

```bash
node --test scripts/test-konative-priority-dossier.mjs
node --test scripts/test-konative-tribal-broadband-prospects.mjs
node scripts/konative-priority-dossier.mjs
```

## Zero-send / zero-CRM receipt

`writes_performed: []` for Twenty, Linear, Notion, GitHub, Mailgun, and any
public website.
