import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  SEED_CAP, buildPulse, decideSend, rampPhase, selectBatch, slotQuota, suppressionFromTwenty,
} from './n8n/konative-cadence-lib.mjs';
import {
  FILES, OUTPUT_DIR, buildPulseWorkflow, buildSendWorkflow, render,
} from './n8n/build-konative-cadence-workflows.mjs';

const LIST3 = { id: 3, name: 'Konative — Tribal Broadband (Twenty segment)', tags: [] };
const sub = (id, extra = {}) => ({
  id,
  email: `p${id}@example.test`,
  status: 'enabled',
  attribs: { tier: 'A', company_id: `c${id}`, twenty_person_id: `t${id}` },
  lists: [{ id: 3, name: LIST3.name, subscription_status: 'confirmed' }],
  ...extra,
});
const page = (field, nodes, hasNextPage = false) => ({ data: { [field]: { pageInfo: { hasNextPage }, edges: nodes.map((node) => ({ node })) } } });
const rows = (results) => ({ data: { results, total: results.length } });
const master = { subject: 'S', body: 'Hi {{ UnsubscribeURL }} East Wenatchee', from_email: 'a@b.test', content_type: 'plain', template_id: 1 };
const campaign = (id, day, extra = {}) => ({ id, name: `KON-CADENCE T1 ${day} s0`, status: 'finished', sent: 100, to_send: 100, tags: [], lists: [{ id: 9 }], ...extra });
const seeds = ['2027-01-05', '2027-01-06', '2027-01-07'].map((day, i) => campaign(i + 1, day, { name: `KON-CADENCE T1 ${day} s0 SEED`, sent: 4 }));

// Tuesday 2027-01-12, 08:00 Pacific: day 8 of the ramp.
const NOW = '2027-01-12T16:00:00Z';
const input = (extra = {}) => ({
  now: NOW,
  lists: rows([LIST3]),
  subscribers: rows(Array.from({ length: 50 }, (_, i) => sub(i + 1))),
  campaigns: rows(seeds),
  bounces: rows([]),
  master: null,
  twentyPeople: [page('people', [])],
  twentyNotes: [page('notes', [])],
  inject: { master },
  ...extra,
});

test('a due slot sends its share of the day cap', () => {
  const d = decideSend(input());
  assert.equal(d.action, 'send', d.reason);
  assert.equal(d.phase, 1);
  assert.equal(d.cap, 30);
  assert.equal(d.batchIds.length, 8); // 30 over four slots: 8, 8, 7, 7
  assert.equal(d.name, 'KON-CADENCE T1 2027-01-12 s0');
});

test('a bounce breach skips the next batch and raises an exception', () => {
  const bounces = rows([1, 2, 3].map((n) => ({ type: 'hard', campaign: { id: 3 }, subscriber_uuid: `u${n}`, created_at: '2027-01-07T20:00:00Z' })));
  const d = decideSend(input({ bounces }));
  assert.equal(d.action, 'skip');
  assert.equal(d.reason, 'guardrail-breach');
  assert.deepEqual(d.batchIds, []);
  assert.equal(d.alerts.length, 1);
});

test('one complaint breaches, and after the pause the ramp is one phase lower', () => {
  const history = [...seeds, campaign(4, '2027-01-12')];
  const bounces = rows([{ type: 'complaint', campaign: { id: 4 }, subscriber_uuid: 'u', created_at: '2027-01-12T18:00:00Z' }]);
  const paused = decideSend(input({ campaigns: rows(history), bounces, now: '2027-01-13T16:00:00Z' }));
  assert.equal(paused.reason, 'guardrail-breach');
  // Thursday the 14th would be phase 1; dropped one phase it goes to the seed list only.
  const after = decideSend(input({
    campaigns: rows(history), bounces, now: '2027-01-14T16:00:00Z',
    lists: rows([LIST3, { id: 5, name: 'TEST', tags: ['cadence-seed'] }]),
    subscribers: rows([sub(1), sub(99, { lists: [{ id: 5, name: 'TEST', subscription_status: 'confirmed' }] })]),
  }));
  assert.equal(after.phase, 0);
  assert.deepEqual(after.batchIds, [99]);
});

test('suppression covers every Twenty address, the person id, and an opt-out on any list', () => {
  const subscribers = rows([
    sub(1, { email: 'Second@Example.test' }),
    sub(2), // Twenty person opted out under an address Listmonk never had
    sub(3, { lists: [{ id: 3, name: LIST3.name, subscription_status: 'confirmed' }, { id: 8, name: 'KON-CADENCE T1 x', subscription_status: 'unsubscribed' }] }),
    sub(4, { status: 'blocklisted' }),
    sub(5),
  ]);
  const twentyPeople = [page('people', [
    { id: 'zz', emails: { primaryEmail: 'first@example.test', additionalEmails: ['second@example.test'] } },
    { id: 't2', emails: { primaryEmail: 'new@example.test' } },
  ])];
  const d = decideSend(input({ subscribers, twentyPeople }));
  assert.deepEqual(d.batchIds, [5]);
  assert.deepEqual(d.optOutIds, [1, 2, 3, 4]);
});

test('an unreadable or half-read suppression source sends nothing and alerts', () => {
  for (const twentyPeople of [[{ errors: [{ message: 'no' }] }], [page('people', [], true)], []]) {
    const d = decideSend(input({ twentyPeople }));
    assert.equal(d.reason, 'source-unreadable');
    assert.equal(d.batchIds.length, 0);
    assert.equal(d.alerts.length, 1);
  }
  assert.throws(() => suppressionFromTwenty([page('people', [])], [page('notes', [{ noteTargets: { edges: [{ node: { targetPerson: null } }] } }])]));
});

test('without a master campaign, or without its footer, nothing sends', () => {
  assert.equal(decideSend(input({ inject: {} })).reason, 'no-master-campaign');
  assert.equal(decideSend(input({ inject: { master: { ...master, body: 'no footer' } } })).reason, 'master-missing-footer');
});

test('a slot sends once, and never outside Tue-Thu 08-11 Pacific', () => {
  assert.equal(decideSend(input({ campaigns: rows([...seeds, campaign(4, '2027-01-12', { sent: 0, to_send: 8 })]) })).reason, 'slot-already-sent');
  assert.equal(decideSend(input({ now: '2027-01-11T16:00:00Z' })).reason, 'outside-send-window');
  assert.equal(decideSend(input({ now: '2027-01-12T23:00:00Z' })).reason, 'outside-send-window');
});

test('ramp: seed until three seed days, then 20, 40, 60, 100', () => {
  const s = [{ day: '2027-01-05', seed: true }, { day: '2027-01-06', seed: true }, { day: '2027-01-07', seed: true }];
  assert.equal(rampPhase([], '2027-01-05').cap, SEED_CAP);
  assert.equal(rampPhase(s.slice(0, 2), '2027-01-20').phase, 0);
  assert.equal(rampPhase(s, '2027-01-08').cap, 20);
  assert.equal(rampPhase(s, '2027-01-14').cap, 40);
  assert.equal(rampPhase(s, '2027-01-19').cap, 60);
  assert.equal(rampPhase(s, '2027-01-26').cap, 100);
  assert.equal(slotQuota(30, 0, false) + slotQuota(30, 1, false) + slotQuota(30, 2, false) + slotQuota(30, 3, false), 30);
});

test('Tier B stays at or under 20%, Tier C never goes, two per company', () => {
  const subscribers = [
    ...Array.from({ length: 8 }, (_, i) => sub(i + 1)),
    ...Array.from({ length: 8 }, (_, i) => sub(i + 20, { attribs: { tier: 'B', company_id: `b${i}` } })),
    sub(40, { attribs: { tier: 'C', company_id: 'x' } }),
    ...[50, 51, 52].map((id) => sub(id, { attribs: { tier: 'A', company_id: 'same' } })),
  ];
  const batch = selectBatch({ subscribers, sourceListId: 3, suppression: { emails: new Set(), personIds: new Set() }, size: 100, tiers: ['A', 'B'], seedOnly: false });
  const tiers = batch.map((s) => s.attribs.tier);
  assert.ok(!tiers.includes('C'));
  assert.ok(tiers.filter((t) => t === 'B').length / tiers.length <= 0.2);
  assert.equal(batch.filter((s) => s.attribs.company_id === 'same').length, 2);
});

test('pulse counts non-test sends and refuses another account\'s Kit key', () => {
  const base = {
    now: NOW,
    campaigns: rows([
      campaign(1, '2027-01-12', { sent: 8, started_at: '2027-01-12T10:00:00Z' }),
      { id: 2, name: 'test', status: 'finished', sent: 1, lists: [{ id: 5 }], started_at: '2027-01-12T10:00:00Z' },
    ]),
    bounces: rows([]),
    subscribers: rows([sub(1)]),
    replyNotes: { data: { notes: { totalCount: 0 } } },
    captureNotes: { data: { notes: { totalCount: 0 } } },
  };
  const unconnected = buildPulse({ ...base, kitConnected: false });
  assert.equal(unconnected.sent24h, 8);
  assert.equal(unconnected.kitSignups24h, null);
  assert.match(unconnected.message, /reply capture not connected/);
  const other = buildPulse({ ...base, kitConnected: true, kitAccount: { account: { primary_email_address: 'other@tolowa.net' } }, kitSignups: { pagination: { total_count: 7 } } });
  assert.equal(other.kitSignups24h, null);
  const ours = buildPulse({ ...base, kitConnected: true, kitAccount: { account: { primary_email_address: 'konative@tolowa.net' } }, kitSignups: { pagination: { total_count: 7 } } });
  assert.equal(ours.kitSignups24h, 7);
});

test('the send workflow is inactive; test copies cannot start a campaign', () => {
  const live = JSON.parse(readFileSync(resolve(OUTPUT_DIR, 'konative-daily-send.workflow.json'), 'utf8'));
  assert.equal(live.active, false);
  assert.ok(live.nodes.some((n) => n.name === 'Start campaign'));
  for (const mode of ['decide', 'prepare']) {
    const copy = buildSendWorkflow({ mode, webhookPath: 'x' });
    assert.ok(!JSON.stringify(copy.nodes).includes("status: 'running'"), mode);
  }
  const writes = buildSendWorkflow({ mode: 'decide', webhookPath: 'x' }).nodes.filter((n) => ['PUT', 'POST'].includes(n.parameters.method) && String(n.parameters.url).includes('gokonative'));
  assert.deepEqual(writes, []);
});

test('the committed JSON matches the builder, and every Code node parses', () => {
  for (const [name, build] of Object.entries(FILES)) {
    assert.equal(readFileSync(resolve(OUTPUT_DIR, name), 'utf8'), render(build()), `${name} is stale: run the builder`);
  }
  for (const workflow of [buildSendWorkflow(), buildPulseWorkflow()]) {
    for (const node of workflow.nodes.filter((n) => n.type.endsWith('.code'))) {
      assert.doesNotThrow(() => new Function(node.parameters.jsCode), `${workflow.name}: ${node.name}`);
    }
  }
});
