import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  loadDataset,
  loadJson,
  validateDataset,
  main,
} from './konative-tribal-broadband-prospects.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const data = loadDataset(join(repoRoot, 'config/konative-tribal-broadband-prospects-v0.1.0.json'));
const roster = loadJson(join(repoRoot, 'config/konative-federal-indian-entities-2026-01899.json'));
const ntia = loadJson(join(repoRoot, 'config/konative-ntia-tbcp-awardees-observed-2026-08-31.json'));

test('checked-in dataset is source-cited, FR-revalidated, and does not invent personal emails', () => {
  const report = validateDataset(data, { roster, ntia });
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.ok(report.record_count >= 15);
  assert.equal(data.live_fetch_status, 'acquired_via_browseros_neo');
  assert.equal(data.campaign_ready, 0);
  assert.ok(data.acquisition_queue.length >= 3);
  assert.equal(data.records.every((row) => row.public_person === null), true);
  assert.equal(data.records.every((row) => row.campaign_ready === false), true);
  assert.equal(data.records.filter((row) => row.public_email).every((row) => row.email_kind === 'role_mailbox'), true);
});

test('official federally recognized count is the published 575, not a guessed 574', () => {
  assert.equal(data.official_federal_register.official_count, 575);
  assert.equal(roster.official_source.abstract_count, 575);
  assert.equal(roster.official_source.document_number, '2026-01899');
  assert.equal(roster.official_source.publication_date, '2026-01-30');
  assert.equal(roster.counts.parsed_listing_rows, 577);
  assert.equal(roster.counts.see_alias_rows, 4);
  assert.equal(roster.counts.canonical_entity_rows, 573);
  assert.equal(data.coverage.full_roster_complete, false);
  assert.equal(data.coverage.contact_enrichment_complete, false);
  assert.ok(data.remaining_contact_queue.length >= 200);
  assert.equal(data.coverage.contact_enriched_organizations, data.records.length);
});

test('organization kinds distinguish tribe, enterprise, utility/telecom, and remaining NTIA classes', () => {
  const kinds = new Set(data.records.map((row) => row.organization_kind));
  assert.equal(kinds.has('tribe'), true);
  assert.equal(kinds.has('tribal_enterprise'), true);
  assert.equal(kinds.has('utility_telecom'), true);
  const ntiaKinds = new Set(ntia.organizations.map((row) => row.organization_kind));
  assert.equal(ntiaKinds.has('consortium'), true);
  assert.equal(ntiaKinds.has('economic_development_or_enterprise'), true);
  assert.ok(ntia.organizations.length >= 250);
});

test('role mailboxes cannot be marked personal', () => {
  const bad = structuredClone(data);
  bad.records[0].public_email = 'gm@example.test';
  bad.records[0].email_kind = 'personal';
  const report = validateDataset(bad, { roster, ntia });
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((item) => /role mailbox marked personal/.test(item)));
});

test('CLI writes validation and an executable acquisition script outside the repo', () => {
  const outputDir = mkdtempSync(join(tmpdir(), 'konative-prospects-'));
  const report = main(['--output-dir', outputDir], { cwd: repoRoot });
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.equal(report.campaign_ready, 0);
});
