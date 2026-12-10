import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import {
  TAG_VALUE,
  SCORE_THRESHOLD,
  PROXIMITY_KM,
  assertMetadataOptionsPreserve,
  assertOutboundCountsUnchanged,
  assertOutputOutsideRepo,
  buildMetadataPatchOptions,
  geocodeCacheKey,
  buildStagedMatches,
  entityMatch,
  fetchAllMarkerNoteCompanyIds,
  filterRecentProjects,
  haversineKm,
  isExcludedCompany,
  isRobotHostname,
  markerNoteCompanyIdsFromNotesPage,
  mergeRelationshipTags,
  namesMatch,
  networkRoleMatch,
  normalizeOrgName,
  normalizeStateProvince,
  planApply,
  proximityMatch,
  scoreForMatchType,
  verifyApproval,
} from './konative-dc-proximity-tag.mjs';
import { sha256 } from './konative-warm-path-inventory.mjs';

const project = {
  id: 'p1',
  project: 'Test campus',
  developer: 'Hyperscale Co',
  city: 'Dallas',
  stateProvince: 'TX',
  country: 'US',
  lat: 32.7767,
  lng: -96.797,
  sourceUrl: 'https://example.test/announce',
  announcedDate: '2025-06-01',
  entityNames: ['Hyperscale Co', 'Amazon', 'County of Dallas'],
  metro: 'Dallas',
};

const company = (id, over = {}) => ({
  id,
  name: `Company ${id}`,
  relationshipTags: [],
  vertical: null,
  domainName: { primaryLinkUrl: `https://${id}.example.test` },
  address: { addressCity: 'Dallas', addressState: 'TX', addressCountry: 'US', addressLat: 32.78, addressLng: -96.8 },
  ...over,
});

test('normalizeOrgName strips legal suffixes for entity match', () => {
  assert.equal(normalizeOrgName('Hyperscale Co., Inc.'), 'hyperscale');
  assert.equal(normalizeOrgName('  Hyperscale   LLC '), 'hyperscale');
});

test('entity match is exact normalized equality only', () => {
  assert.equal(entityMatch(company('1', { name: 'Hyperscale Co' }), project).match, true);
  assert.equal(entityMatch(company('2', { name: 'Metaltech4x4' }), project).match, false);
  assert.equal(entityMatch(company('3', { name: 'Amazon Pest Control' }), project).match, false);
  assert.equal(namesMatch('Amazon', 'Amazon Web Services'), false);
  assert.equal(scoreForMatchType('entity'), 100);
});

test('geocodeCacheKey normalizes Texas to TX', () => {
  assert.equal(geocodeCacheKey('Dallas', 'Texas', 'US'), geocodeCacheKey('Dallas', 'TX', 'US'));
});

test('proximity uses geocode cache when address lacks lat/lng', () => {
  const cache = { [geocodeCacheKey('Dallas', 'Texas', 'US')]: { lat: 32.78, lng: -96.8 } };
  const c = company('1', { address: { addressCity: 'Dallas', addressState: 'TX', addressCountry: 'US' } });
  assert.equal(proximityMatch(c, project, cache).match, true);
});

test('proximity within 50km matches', () => {
  const hit = proximityMatch(company('1'), project);
  assert.equal(hit.match, true);
  assert.ok(hit.distanceKm < PROXIMITY_KM);
});

test('haversineKm is symmetric and near-zero for same point', () => {
  assert.ok(haversineKm(32, -96, 32, -96) < 0.01);
  const d = haversineKm(32, -96, 33, -96);
  assert.ok(d > 100 && d < 120);
});

test('vendors and robot domains are excluded', () => {
  assert.equal(isExcludedCompany(company('1', { relationshipTags: ['VENDOR'] })).reason, 'vendor_tag');
  assert.equal(isExcludedCompany(company('2', { domainName: { primaryLinkUrl: 'https://mailchimp.com' } })).reason, 'robot_domain');
  assert.equal(isExcludedCompany(company('4', { domainName: { primaryLinkUrl: 'https://app.mailchimp.com' } })).reason, 'robot_domain');
  assert.equal(isRobotHostname('mail.sendgrid.net'), true);
  assert.equal(isExcludedCompany(company('3', { name: 'Weekly Newsletter Robots' })).reason, 'robot_name');
});

test('network role requires distance within 50km when coordinates exist', () => {
  const fiberCo = company('1', { name: 'Lone Star Fiber LLC', address: { addressCity: 'Dallas', addressState: 'TX', addressCountry: 'US', addressLat: 32.9, addressLng: -96.9 } });
  assert.equal(networkRoleMatch(fiberCo, project).match, true);
  const elPaso = company('2', { name: 'El Paso Fiber LLC', address: { addressCity: 'El Paso', addressState: 'TX', addressCountry: 'US', addressLat: 31.76, addressLng: -106.48 } });
  assert.equal(networkRoleMatch(elPaso, project).match, false);
  const wrongState = company('3', { name: 'Fiber Works', address: { addressCity: 'Seattle', addressState: 'WA', addressCountry: 'US', addressLat: 47.6, addressLng: -122.3 } });
  assert.equal(networkRoleMatch(wrongState, project).match, false);
});

test('normalizeStateProvince maps Texas to TX', () => {
  assert.equal(normalizeStateProvince('Texas'), 'TX');
  assert.equal(normalizeStateProvince('tx'), 'TX');
});

test('filterRecentProjects drops announcements outside 24-month window', () => {
  const old = { ...project, id: 'old', announcedDate: '2020-01-01' };
  const recent = filterRecentProjects([old, project], { now: new Date('2026-12-06'), windowMonths: 24 });
  assert.deepEqual(recent.map((p) => p.id), ['p1']);
});

test('buildStagedMatches keeps best score per company', () => {
  const ent = company('ent', { name: 'Hyperscale Co' });
  const prox = company('prox', { name: 'Nearby Services' });
  const { rows } = buildStagedMatches([ent, prox], [project], { threshold: SCORE_THRESHOLD });
  const byId = Object.fromEntries(rows.map((r) => [r.company_id, r]));
  assert.equal(byId.ent.match_type, 'entity');
  assert.equal(byId.prox.match_type, 'proximity');
});

test('mergeRelationshipTags is additive and idempotent', () => {
  assert.deepEqual(mergeRelationshipTags(['CLIENT'], TAG_VALUE), ['CLIENT', TAG_VALUE]);
  assert.deepEqual(mergeRelationshipTags(['CLIENT', TAG_VALUE], TAG_VALUE), ['CLIENT', TAG_VALUE]);
});

test('planApply skips companies with existing marker notes', () => {
  const rows = [
    { company_id: 'a', company_name: 'A', score: 100, match_type: 'entity', project: 'P', source_url: 'https://x.test', distance_km: null, state_province: 'TX' },
    { company_id: 'b', company_name: 'B', score: 30, match_type: 'proximity', project: 'P', source_url: 'https://x.test', distance_km: 1, state_province: 'TX' },
  ];
  const plan = planApply(rows, { existingNoteCompanyIds: ['a'] }, { limit: 10 });
  assert.deepEqual(plan.create.map((r) => r.company_id), ['b']);
  assert.equal(plan.skip[0].reason, 'note_exists');
  assert.equal(plan.remaining, 0);
});

test('marker notes pagination merges all pages', async () => {
  const pages = [
    {
      notes: {
        pageInfo: { hasNextPage: true, endCursor: 'c1' },
        edges: [{ node: { noteTargets: { edges: [{ node: { targetCompanyId: 'a' } }] } } }],
      },
    },
    {
      notes: {
        pageInfo: { hasNextPage: false, endCursor: null },
        edges: [{ node: { noteTargets: { edges: [{ node: { targetCompanyId: 'b' } }] } } }],
      },
    },
  ];
  let i = 0;
  const ids = await fetchAllMarkerNoteCompanyIds({
    baseUrl: 'https://example.test',
    token: 't',
    fetchImpl: async () => pages[i++],
  });
  assert.deepEqual(ids.sort(), ['a', 'b']);
  assert.equal(markerNoteCompanyIdsFromNotesPage(pages[0].notes).join(','), 'a');
});

test('assertOutboundCountsUnchanged fails when campaigns move', () => {
  assert.throws(
    () => assertOutboundCountsUnchanged({ message_campaigns: 0, messages: 1 }, { message_campaigns: 1, messages: 1 }),
    /message_campaigns/,
  );
});

test('verifyApproval refuses hash mismatch', () => {
  const text = '{"rows":[]}\n';
  verifyApproval(text, sha256(text));
  assert.throws(() => verifyApproval(text, 'deadbeef'), /does not match/);
});

test('assertOutputOutsideRepo rejects paths inside the repository', () => {
  const repo = mkdtempSync(join(tmpdir(), 'kon51-repo-'));
  const inside = join(repo, 'artifacts');
  mkdirSync(inside);
  assert.throws(() => assertOutputOutsideRepo(inside, repo), /inside Git repository/);
  const outside = mkdtempSync(join(tmpdir(), 'kon51-out-'));
  assert.equal(assertOutputOutsideRepo(outside, repo), resolve(outside));
  const tricky = join(repo, '..foo');
  mkdirSync(tricky, { recursive: true });
  assert.throws(() => assertOutputOutsideRepo(tricky, repo), /inside Git repository/);
});

test('assertMetadataOptionsPreserve blocks truncating baseline enums', () => {
  assert.throws(
    () => assertMetadataOptionsPreserve([{ value: 'DC_PROXIMITY' }], ['CLIENT', 'VENDOR']),
    /CLIENT/,
  );
});

test('buildMetadataPatchOptions adds DC_PROXIMITY once', () => {
  const base = [{ value: 'CLIENT', label: 'Client', position: 0 }];
  const first = buildMetadataPatchOptions(base, { value: 'DC_PROXIMITY', label: 'DC proximity', color: 'turquoise' });
  assert.equal(first.changed, true);
  assert.equal(first.options.length, 2);
  const second = buildMetadataPatchOptions(first.options, { value: 'DC_PROXIMITY', label: 'DC proximity', color: 'turquoise' });
  assert.equal(second.changed, false);
});