import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SPEC,
  orgCandidateKey,
  refuseApply,
  loadSpec,
  simulateRepair,
  buildReceipt,
  main,
} from './konative-twenty-company-repair.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const spec = loadSpec(join(repoRoot, DEFAULT_SPEC));

test('candidate keys reproduce the v1/v2 contract for cited legal names', () => {
  for (const org of spec.organizations) {
    assert.equal(orgCandidateKey(org.legal_name, org.root_domain), org.candidate_key, org.legal_name);
  }
});

test('spec names exactly four creates, seven normalizations, 27 reassignments, five quarantines', () => {
  const simulation = simulateRepair(spec);
  assert.equal(simulation.counts.creates, 4);
  assert.equal(simulation.counts.normalizations, 7);
  assert.equal(simulation.counts.reassignments, 27);
  assert.equal(simulation.counts.quarantines, 5);
  assert.equal(simulation.counts.eligible_reassignments, 21);
  assert.equal(simulation.counts.extra_universe_reassignments, 6);
  assert.deepEqual(simulation.writes_performed, []);
});

test('five corrupt companies own exactly 27 planned relationships', () => {
  const bySource = {};
  for (const row of spec.reassignments) {
    bySource[row.from_company_id] = (bySource[row.from_company_id] || 0) + 1;
  }
  for (const company of spec.corrupt_companies) {
    assert.equal(bySource[company.id], company.live_relationship_count, company.corrupt_identity);
  }
  assert.equal(spec.reassignments.length, 27);
});

test('receipt distinguishes relationship repair from campaign authority', () => {
  const receipt = buildReceipt(spec, simulateRepair(spec), '2026-08-31T00:00:00.000Z');
  assert.equal(receipt.mode, 'NO_WRITE');
  assert.equal(receipt.twenty_mutations, 0);
  assert.equal(receipt.sends, 0);
  assert.equal(receipt.distinctions.campaign_authority, false);
  assert.equal(receipt.distinctions.cohort_membership, false);
  assert.equal(receipt.rollback.inverse_person_company.length, 27);
  assert.ok(receipt.approval_required.includes('all 27 person-to-company reassignments'));
});

test('unpublished duplicate UUIDs are reported rather than invented', () => {
  const simulation = simulateRepair(spec);
  const unpublished = simulation.mismatches.find((row) => row.kind === 'unpublished_duplicate_uuids');
  assert.ok(unpublished);
  assert.equal(unpublished.count, 2);
  assert.equal(simulation.unresolved_quarantines.every((row) => row.uuid === null), true);
});

test('--apply is refused before any write path', () => {
  assert.throws(() => refuseApply(true), /CRM writes are not authorized/);
  assert.doesNotThrow(() => refuseApply(false));
});

test('CLI dry-run writes receipts outside the repo and performs no writes', () => {
  const outputDir = mkdtempSync(join(tmpdir(), 'konative-repair-'));
  const { receipt } = main(['--output-dir', outputDir], { cwd: repoRoot });
  assert.equal(receipt.mode, 'NO_WRITE');
  assert.deepEqual(receipt.writes_performed, []);
  const saved = JSON.parse(readFileSync(join(outputDir, 'company-repair-dry-run-receipt.json'), 'utf8'));
  assert.equal(saved.creates.length, 4);
  assert.equal(saved.normalizations.length, 7);
  assert.equal(saved.reassignments.length, 27);
  assert.equal(saved.quarantines.length, 5);
  const rollback = JSON.parse(readFileSync(join(outputDir, 'company-repair-rollback.json'), 'utf8'));
  assert.equal(rollback.inverse_person_company.length, 27);
});

test('refuses private receipts inside the git repository', () => {
  assert.throws(
    () => main(['--output-dir', join(repoRoot, 'tmp-repair-out')], { cwd: repoRoot }),
    /Refusing to write private repair receipts/,
  );
});
