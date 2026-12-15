import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyOutreachTier, applyDuplicateAndCompanyCaps, assignTiers } from './konative-outreach-tier.mjs';
import { resolveListId } from './listmonk-segment-sync.mjs';
import {
  buildExportRows,
  filterSuppressedRows,
  summarizeSegment,
  toListmonkManifest,
} from './konative-tribal-broadband-segment-loader.mjs';

test('summarizeSegment matches prime segment shape', () => {
  const people = Array.from({ length: 925 }, (_, i) => ({
    emails: { primaryEmail: `u${i}@tribe.test` },
    company: { id: `c${i % 207}` },
  }));
  const summary = summarizeSegment({
    people,
    totalCount: 925,
    companyStats: { totalCount: 228, withPeople: 207, withoutPeople: 21 },
  });
  assert.equal(summary.companiesTotal, 228);
  assert.equal(summary.companiesWithPeople, 207);
  assert.equal(summary.peopleWithPrimaryEmail, 925);
});

test('filterSuppressedRows removes Twenty-suppressed addresses', () => {
  const rows = [{ email: 'a@x.test' }, { email: 'b@x.test' }];
  const { kept, rejected } = filterSuppressedRows(rows, new Set(['b@x.test']));
  assert.equal(kept.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].rejectReason, 'twenty_suppression');
});

test('assignTiers marks webmail and duplicates as Tier C', () => {
  const tiered = assignTiers([
    { email: 'lead@tribal-nation.gov', name: 'Ada Lovelace', jobTitle: 'Broadband Director', companyId: 'c1' },
    { email: 'ada@gmail.com', name: 'Ada Lovelace', jobTitle: 'Director', companyId: 'c1' },
    { email: 'info@tribal-nation.gov', name: 'Office', jobTitle: 'IT', companyId: 'c2' },
    { email: 'dup@tribal-nation.gov', name: 'One', jobTitle: 'IT', companyId: 'c3' },
    { email: 'dup@tribal-nation.gov', name: 'Two', jobTitle: 'IT', companyId: 'c4' },
  ]);
  const byEmail = Object.fromEntries(tiered.map((r) => [r.email, r.tier]));
  assert.equal(byEmail['lead@tribal-nation.gov'], 'A');
  assert.equal(byEmail['ada@gmail.com'], 'C');
  assert.equal(byEmail['info@tribal-nation.gov'], 'C');
  assert.equal(byEmail['dup@tribal-nation.gov'], 'C');
});

test('toListmonkManifest excludes Tier C and carries tier attribs', () => {
  const manifest = toListmonkManifest(
    [
      { email: 'a@x.test', name: 'A', tier: 'A', tierReason: 'ok', companyId: '1', companyName: 'Co', twentyPersonId: 'p1', jobTitle: 'Director' },
      { email: 'b@x.test', name: 'B', tier: 'C', tierReason: 'webmail' },
    ],
    'konative-tribal-broadband-twenty',
  );
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0].attribs.tier, 'A');
});

test('resolveListId falls back to configured list id when slug missing', () => {
  const idx = new Map([['id:3', 3]]);
  assert.equal(resolveListId(idx, 'missing-slug', 3), 3);
});

test('classifyOutreachTier catchall is Tier B', () => {
  const r = classifyOutreachTier({
    email: 'x@agency.gov',
    name: 'Pat Smith',
    jobTitle: 'Director',
    verificationResult: 'catchall',
  });
  assert.equal(r.tier, 'B');
});

test('applyDuplicateAndCompanyCaps enforces two contacts per company', () => {
  const rows = [
    { email: 'a1@c.test', companyId: 'co' },
    { email: 'a2@c.test', companyId: 'co' },
    { email: 'a3@c.test', companyId: 'co' },
  ];
  const out = applyDuplicateAndCompanyCaps(rows.map((r) => ({ ...r, tier: 'A' })));
  const third = out.find((r) => r.email === 'a3@c.test');
  assert.equal(third.tier, 'C');
});