import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DOSSIER_VERSION,
  TARGET_COUNT,
  loadJson,
  selectPriorityOrganizations,
  validateDossier,
  main,
} from './konative-priority-dossier.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const prospects = loadJson(join(repoRoot, 'config/konative-tribal-broadband-prospects-v0.1.0.json'));
const ntia = loadJson(join(repoRoot, 'config/konative-ntia-tbcp-awardees-observed-2026-08-31.json'));
const dossier = loadJson(join(repoRoot, 'config/konative-first-contact-research-dossier-2026-08-31.json'));

test('deterministic scoring selects 25 remaining-queue orgs, utility/telecom first', () => {
  const selection = selectPriorityOrganizations(prospects, ntia);
  assert.equal(selection.selected.length, TARGET_COUNT);
  assert.equal(selection.selected[0].id, 'saddleback-communications');
  assert.equal(selection.selected[0].total, 118);
  assert.equal(selection.selected[24].id, 'osni-ponca-llc');
  const kinds = selection.selected.reduce((acc, row) => {
    acc[row.organization_kind] = (acc[row.organization_kind] || 0) + 1;
    return acc;
  }, {});
  assert.deepEqual(kinds, {
    utility_telecom: 8,
    consortium: 6,
    economic_development_or_enterprise: 11,
  });
  const ids = selection.selected.map((row) => row.id);
  assert.equal(new Set(ids).size, TARGET_COUNT);
});

test('dossier matches scoring, stays research-only, and does not consume the 238-row queue', () => {
  const report = validateDossier(dossier, { prospects, ntia });
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.equal(dossier.dataset_version, DOSSIER_VERSION);
  assert.equal(dossier.campaign_ready, 0);
  assert.equal(dossier.is_recipient_list, false);
  assert.deepEqual(dossier.writes_performed, []);
  assert.equal(prospects.remaining_contact_queue.length, 238);
  assert.equal(prospects.campaign_ready, 0);
  assert.equal(dossier.organizations.every((row) => row.campaign_ready === false), true);
  assert.equal(dossier.organizations.every((row) => row.public_person === null), true);
  assert.equal(dossier.organizations.every((row) => row.geography.serviceability_status === 'unverified'), true);
  assert.equal(dossier.organizations.filter((row) => row.official_public_contact_path.kind === 'fcc_499_customer_inquiries_telephone').length, 5);
  assert.equal(dossier.organizations.filter((row) => row.official_public_contact_path.kind === 'not_observed_on_official_source_this_pass').length, 20);
});

test('CLI validation reports campaign_ready 0 and empty writes_performed', () => {
  const report = main({ cwd: repoRoot });
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.equal(report.campaign_ready, 0);
  assert.deepEqual(report.writes_performed, []);
  assert.equal(report.organization_count, 25);
});
