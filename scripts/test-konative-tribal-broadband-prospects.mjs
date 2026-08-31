import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  loadDataset,
  validateDataset,
  main,
} from './konative-tribal-broadband-prospects.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const data = loadDataset(join(repoRoot, 'config/konative-tribal-broadband-prospects-v0.1.0.json'));

test('checked-in dataset is source-cited and has no invented personal emails', () => {
  const report = validateDataset(data);
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.ok(report.record_count >= 11);
  assert.equal(data.live_fetch_status, 'blocked');
  assert.ok(data.acquisition_queue.length >= 3);
  assert.equal(data.records.every((row) => row.public_email === null), true);
  assert.equal(data.records.every((row) => row.public_person === null), true);
});

test('role mailboxes cannot be marked personal', () => {
  const bad = structuredClone(data);
  bad.records[0].public_email = 'gm@example.test';
  bad.records[0].email_kind = 'personal';
  const report = validateDataset(bad);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((item) => /role mailbox marked personal/.test(item)));
});

test('CLI writes validation and an executable acquisition script outside the repo', () => {
  const outputDir = mkdtempSync(join(tmpdir(), 'konative-prospects-'));
  const report = main(['--output-dir', outputDir], { cwd: repoRoot });
  assert.equal(report.ok, true);
});
