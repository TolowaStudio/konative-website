import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildReadinessReport,
  evaluateRecord,
  loadPolicy,
  main,
} from './konative-first-send-readiness.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const policy = loadPolicy(join(repoRoot, 'config/konative-first-send-gates-v0.1.0.json'));

function row(overrides = {}) {
  return {
    person_id: 'person-clean',
    company_id: 'company-clean',
    email: 'network@example.test',
    outreach_status: 'NOT_CONTACTED',
    working_cohort_selected: 'true',
    campaign_readiness_blockers: 'campaign_segment_not_approved',
    ...overrides,
  };
}

test('every named gate blocks campaign_ready until evidenced', () => {
  const result = evaluateRecord(row(), policy);
  assert.equal(result.campaign_ready, false);
  assert.ok(result.exclusion_reasons.includes('sender_reply_not_authenticated'));
  assert.ok(result.exclusion_reasons.includes('suppression_check_not_run'));
  assert.ok(result.exclusion_reasons.includes('cost_receipt_missing'));
  assert.ok(result.exclusion_reasons.includes('copy_not_approved'));
  assert.ok(result.exclusion_reasons.includes('exact_recipient_not_approved'));
  assert.ok(result.exclusion_reasons.includes('jurisdiction_policy_not_run'));
  assert.ok(result.exclusion_reasons.includes('prior_contact_not_checked'));
});

test('corrupt-company people keep relationship_integrity_unverified', () => {
  const result = evaluateRecord(row({
    person_id: '875c0a41-1c5b-405a-a198-dd12a993690b',
  }), policy);
  assert.ok(result.exclusion_reasons.includes('relationship_integrity_unverified'));
  assert.equal(result.campaign_ready, false);
});

test('role mailboxes are not treated as personal addresses', () => {
  const result = evaluateRecord(row({ email: 'gm@siyeh.test' }), policy);
  assert.ok(result.exclusion_reasons.includes('role_mailbox_not_personal_address'));
});

test('identity failure is reported instead of inferred', () => {
  const result = evaluateRecord(row({ person_id: '', company_id: '' }), policy);
  assert.ok(result.exclusion_reasons.includes('identity_unresolved'));
});

test('report campaign_ready count is zero for current global evidence', () => {
  const report = buildReadinessReport({
    policy,
    eligibleRows: [row({ person_id: 'p1' }), row({ person_id: 'p2', working_cohort_selected: 'false' })],
    queuedRows: [row({
      person_id: 'q1',
      working_cohort_selected: 'false',
      exclusion_reasons: 'unsafe_legacy_queue',
      campaign_readiness_blockers: 'unsafe_legacy_queue',
    })],
    generatedAt: '2026-08-31T00:00:00.000Z',
  });
  assert.equal(report.counts.campaign_ready, 0);
  assert.equal(report.counts.technically_eligible, 2);
  assert.equal(report.counts.working_cohort, 1);
  assert.equal(report.counts.unsafe_queued, 1);
  assert.equal(report.exclusions.length, 3);
  assert.ok(report.exclusions.every((item) => item.exclusion_reasons.length > 0));
  assert.equal(report.relationship_holds.spec_count, 27);
  assert.equal(report.gates.find((gate) => gate.id === 'identity').scope, 'record');
});

test('CLI writes a private report and keeps campaign_ready at zero', () => {
  const dir = mkdtempSync(join(tmpdir(), 'konative-ready-'));
  const candidates = join(dir, 'candidates.csv');
  const queued = join(dir, 'queued.csv');
  const header = 'person_id,company_id,email,outreach_status,working_cohort_selected,campaign_readiness_blockers,exclusion_reasons';
  writeFileSync(candidates, `${header}\np1,c1,a@x.test,NOT_CONTACTED,true,campaign_segment_not_approved,\n`);
  writeFileSync(queued, `${header}\nq1,c2,b@x.test,QUEUED,false,unsafe_legacy_queue,unsafe_legacy_queue\n`);
  const outputDir = mkdtempSync(join(tmpdir(), 'konative-ready-out-'));
  const report = main([
    '--candidates', candidates,
    '--queued', queued,
    '--output-dir', outputDir,
  ], { cwd: repoRoot });
  assert.equal(report.counts.campaign_ready, 0);
});
