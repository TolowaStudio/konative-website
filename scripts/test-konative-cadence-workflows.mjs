import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  SEED_CAP, buildPulse, cadenceCampaigns, decideSend, guardrail, rampPhase, selectBatch, slotQuota, suppressionFromTwenty,
} from './n8n/konative-cadence-lib.mjs';
import {
  DEFAULT_CREDENTIALS, ERROR_WORKFLOW_ID, FILES, LISTMONK, OUTPUT_DIR, PULSE_NAME, SEND_NAME, TEST_DRAFT_NAME, TOPIC_PLACEHOLDER, TWENTY,
  buildPulseWorkflow, buildSendWorkflow, render,
} from './n8n/build-konative-cadence-workflows.mjs';
import { deploy } from './n8n/deploy-konative-cadence-workflows.mjs';
import { verify } from './n8n/verify-konative-cadence-on-n8n.mjs';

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
// Listmonk numbers every bounce row.
const numbered = (list) => list.map((r, i) => ({ id: i + 1, ...r }));
const master = { subject: 'S', body: 'Hi {{ UnsubscribeURL }} East Wenatchee', from_email: 'a@b.test', content_type: 'plain', template_id: 1 };
const campaign = (id, day, extra = {}) => ({ id, name: `KON-CADENCE T1 ${day} s0`, status: 'finished', sent: 100, to_send: 100, bounces: 0, tags: [], lists: [{ id: 9 }], started_at: null, ...extra });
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
  const bounces = rows(numbered([1, 2, 3].map((n) => ({ type: 'hard', campaign: { id: 3 }, subscriber_uuid: `u${n}`, created_at: '2027-01-07T20:00:00Z' }))));
  const d = decideSend(input({ bounces }));
  assert.equal(d.action, 'skip');
  assert.equal(d.reason, 'guardrail-breach');
  assert.deepEqual(d.batchIds, []);
  assert.equal(d.alerts.length, 1);
});

/**
 * GET /api/bounces as listmonk answers it. Both versions use paginator v1.0.1, where `all` is limit 0 and
 * a number is taken as given. v5.1.0 query-bounces ends `LIMIT $6`, so 0 means no rows; v6.2.0 ends
 * `LIMIT (CASE WHEN $6 < 1 THEN NULL ELSE $6 END)`. An empty page reports a total of 0.
 */
function listmonkBounces(url, stored, version) {
  const asked = new URL(url).searchParams.get('per_page');
  const limit = asked === 'all' ? 0 : Number(asked ?? 20);
  const found = version === '6.2.0' && limit === 0 ? stored : stored.slice(0, limit);
  return { data: { results: found, total: found.length ? stored.length : 0 } };
}
const threeBounces = [1, 2, 3].map((n) => ({ id: n, type: 'hard', campaign: { id: 3 }, subscriber_uuid: `u${n}`, created_at: '2027-01-07T20:00:00Z' }));
const reporting = (count) => rows(seeds.map((c) => (c.id === 3 ? { ...c, bounces: count } : c)));
const urlOf = (workflow, name) => workflow.nodes.find((n) => n.name === name).parameters.url;

test('every built bounce read sees the bounces on listmonk v5.1.0 and v6.2.0', () => {
  const webhookAuth = { id: 'w', name: 'w' };
  const sends = [buildSendWorkflow(), buildSendWorkflow({ mode: 'decide', webhookPath: 'x', webhookAuth })];
  for (const version of ['5.1.0', '6.2.0']) {
    for (const workflow of sends) {
      const bounces = listmonkBounces(urlOf(workflow, 'Bounces'), threeBounces, version);
      const d = decideSend(input({ campaigns: reporting(3), bounces }));
      assert.equal(d.reason, 'guardrail-breach', `${workflow.name} on ${version}`);
    }
    const pulse = buildPulseWorkflow();
    const bounces = listmonkBounces(urlOf(pulse, 'Bounces'), threeBounces, version);
    const report = buildPulse({ ...pulseInput(), campaigns: reporting(3), bounces, kitConnected: false });
    assert.equal(report.upcoming.paused, true, `pulse on ${version}`);
  }
});

test('a bounce read with fewer rows than the campaigns count sends nothing', () => {
  // What v5.1.0 really answered to per_page=all: well formed, and indistinguishable from "no bounces".
  const blind = { data: { results: [], search: '', query: '', total: 0, per_page: 0, page: 0 } };
  const elsewhere = rows(threeBounces.map((b) => ({ ...b, campaign: { id: 1 } })));
  for (const bounces of [blind, rows(threeBounces.slice(1)), elsewhere]) {
    const d = decideSend(input({ campaigns: reporting(3), bounces }));
    assert.deepEqual([d.action, d.reason, d.batchIds, d.alerts.length], ['skip', 'source-unreadable', [], 1]);
    assert.match(d.alerts[0].message, /campaign 3 reports 3 but \d were read/);
    assert.throws(() => buildPulse({ ...pulseInput(), campaigns: reporting(3), bounces, kitConnected: false }), /campaign 3 reports 3/);
  }
  // The same row twice is not two rows: another one was lost.
  const repeated = decideSend(input({ campaigns: reporting(3), bounces: rows([threeBounces[0], threeBounces[0], threeBounces[1]]) }));
  assert.equal(repeated.reason, 'source-unreadable');
  // A test run's injected bounces never stand in for rows the real read lost.
  const injected = decideSend(input({ campaigns: reporting(3), bounces: blind, inject: { master, bounces: threeBounces } }));
  assert.equal(injected.reason, 'source-unreadable');
  // A bounce that lands between the two reads adds a row, which is fine.
  assert.equal(decideSend(input({ campaigns: reporting(2), bounces: rows(threeBounces) })).reason, 'guardrail-breach');
});

test('campaigns are read before bounces, so a new bounce cannot make the read look short', () => {
  for (const workflow of [buildSendWorkflow(), buildPulseWorkflow()]) {
    assert.deepEqual(into(workflow, 'Bounces'), ['Campaigns:0'], workflow.name);
  }
});

test('only a reply note counts as reply capture, not the other listmonk engagement notes', () => {
  const body = buildPulseWorkflow().nodes.find((n) => n.name === 'Reply capture ever').parameters.jsonBody;
  const { query } = JSON.parse(new Function(`return ${body.slice(3, -3)};`)());
  const like = /title: \{ ilike: "([^"]+)" \}/.exec(query)[1];
  const pattern = new RegExp(`^${like.split('%').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  // Titles as crm-ops writes them: `[lm:<event>] Konative <Kind> campaign <id>`.
  assert.ok(pattern.test('[lm:evt-1] Konative Reply campaign 4'));
  for (const kind of ['Sent', 'Opened', 'Bounced', 'Soft bounce', 'Complaint', 'Unsubscribed']) {
    assert.ok(!pattern.test(`[lm:evt-1] Konative ${kind} campaign 4`), kind);
  }
});

test('one complaint breaches, and after the pause the ramp is one phase lower', () => {
  const history = [...seeds, campaign(4, '2027-01-12')];
  const bounces = rows([{ id: 1, type: 'complaint', campaign: { id: 4 }, subscriber_uuid: 'u', created_at: '2027-01-12T18:00:00Z' }]);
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
    { id: 't2', emails: { primaryEmail: 'new@example.test', additionalEmails: null } },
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
});

const targets = (edges, hasNextPage = false) => ({ noteTargets: { pageInfo: { hasNextPage }, edges: edges.map((node) => ({ node })) } });

test('a bulk suppression note suppresses its person, and a malformed one stops the send', () => {
  const noted = [page('notes', [targets([{ targetPerson: { id: 't1', emails: { primaryEmail: 'p1@example.test', additionalEmails: [] } } }])])];
  assert.ok(!decideSend(input({ twentyNotes: noted })).batchIds.includes(1));
  const bad = [
    [page('notes', [targets([{ targetPerson: null }])])],
    [page('notes', [{ noteTargets: null }])],
    [page('notes', [targets([], true)])],
    [{ data: { notes: { pageInfo: { hasNextPage: false } } } }],
  ];
  for (const twentyNotes of bad) assert.equal(decideSend(input({ twentyNotes })).reason, 'source-unreadable');
  assert.throws(() => suppressionFromTwenty([{ data: { people: { pageInfo: { hasNextPage: false } } } }], noted));
});

test('a listmonk read that is short or empty-handed sends nothing', () => {
  const short = { data: { results: [], total: 1 } };
  const nulled = { data: { results: null, total: 0 } };
  for (const key of ['lists', 'subscribers', 'campaigns', 'bounces']) {
    for (const response of [short, nulled, {}]) {
      assert.equal(decideSend(input({ [key]: response })).reason, 'source-unreadable', key);
    }
  }
});

test('a person record that cannot be read stops the send', () => {
  const emails = { primaryEmail: 'x@example.test' };
  const broken = [
    null, {}, { id: 'x' }, { emails }, { id: 'x', emails: null }, { id: 'x', emails: { additionalEmails: 'a@b.test' } },
    { id: 'x', emails: {} }, { id: 'x', emails: [] }, { id: 'x', emails: { primaryEmail: 'a@b.test' } },
    { id: 'x', emails: { primaryEmail: 7, additionalEmails: null } }, { id: 'x', emails: { primaryEmail: null, additionalEmails: [{ address: 'a@b.test' }] } },
    { id: 5, emails: { primaryEmail: '', additionalEmails: [] } },
  ];
  for (const node of broken) {
    const d = decideSend(input({ twentyPeople: [page('people', [node])] }));
    assert.deepEqual([d.reason, d.batchIds.length, d.alerts.length], ['source-unreadable', 0, 1], JSON.stringify(node));
  }
  // A readable person with no address is held by id.
  const byId = decideSend(input({ twentyPeople: [page('people', [{ id: 't1', emails: { primaryEmail: '', additionalEmails: null } }])] }));
  assert.equal(byId.action, 'send');
  assert.ok(!byId.batchIds.includes(1));
});

test('a batch whose campaign never started releases its contacts and raises an alert', () => {
  const name = 'KON-CADENCE T1 2027-01-07 s3';
  const inBatch = (id) => sub(id, { lists: [{ id: 3, name: LIST3.name, subscription_status: 'confirmed' }, { id: 20, name, subscription_status: 'confirmed' }] });
  const lists = rows([LIST3, { id: 20, name, tags: [] }]);
  const run = (batchCampaign) => decideSend(input({ lists, subscribers: rows([inBatch(1), sub(2)]), campaigns: rows([...seeds, ...batchCampaign]) }));

  for (const never of [[], [campaign(8, '2027-01-07', { name, status: 'draft', sent: 0 })], [campaign(8, '2027-01-07', { name, status: 'cancelled', sent: 0 })]]) {
    const d = run(never);
    assert.deepEqual(d.batchIds, [1, 2]);
    assert.deepEqual(d.alerts.map((a) => a.code), ['abandoned-batch']);
  }
  const sent = run([campaign(8, '2027-01-07', { name, status: 'finished', sent: 2 })]);
  assert.deepEqual(sent.batchIds, [2]);
  assert.deepEqual(sent.alerts, []);
  // Finished with nothing sent mailed nobody.
  assert.deepEqual(run([campaign(8, '2027-01-07', { name, status: 'finished', sent: 0 })]).batchIds, [1, 2]);
});

test('a campaign that has not sent yet holds its contacts but is not counted as mailed', () => {
  const name = 'KON-CADENCE T1 2027-01-07 s3';
  const inBatch = (id) => sub(id, { lists: [{ id: 3, name: LIST3.name, subscription_status: 'confirmed' }, { id: 20, name, subscription_status: 'confirmed' }] });
  for (const status of ['scheduled', 'running', 'paused']) {
    const d = decideSend(input({
      lists: rows([LIST3, { id: 20, name, tags: [] }]), subscribers: rows([inBatch(1), sub(2)]),
      campaigns: rows([...seeds, campaign(8, '2027-01-07', { name, status, sent: 0 })]),
    }));
    assert.deepEqual(d.batchIds, [2], status);
    assert.deepEqual(d.alerts.map((a) => a.code), ['stuck-batch'], status);
  }
  // Three seed campaigns that never sent do not move the ramp off the seed list.
  const unsent = seeds.map((c) => ({ ...c, status: 'scheduled', sent: 0 }));
  const d = decideSend(input({ campaigns: rows(unsent), lists: rows([LIST3, { id: 5, name: 'TEST', tags: ['cadence-seed'] }]) }));
  assert.deepEqual([d.phase, d.seedDays], [0, 0]);
  assert.equal(cadenceCampaigns(unsent).filter((c) => c.delivered).length, 0);
});

test('a seed is not mailed again while an earlier seed campaign can still reach it', () => {
  const name = 'KON-CADENCE T1 2027-01-05 s0 SEED';
  const seedList = { id: 5, name: 'TEST', tags: ['cadence-seed'] };
  const seedSub = (id, extra = []) => sub(id, { lists: [{ id: 5, name: 'TEST', subscription_status: 'confirmed' }, ...extra] });
  const waiting = [{ id: 20, name, subscription_status: 'confirmed' }];
  const run = (status, sent) => decideSend(input({
    now: '2027-01-06T16:00:00Z', lists: rows([LIST3, seedList, { id: 20, name, tags: [] }]),
    subscribers: rows([seedSub(91, waiting), seedSub(92)]),
    campaigns: rows([campaign(8, '2027-01-05', { name, status, sent })]),
  }));
  for (const [status, sent] of [['paused', 0], ['scheduled', 0], ['running', 0], ['paused', 1]]) {
    assert.deepEqual(run(status, sent).batchIds, [92], `${status} ${sent}`);
  }
  // A seed campaign that has finished is history: the next day mails the same seeds again.
  assert.deepEqual(run('finished', 2).batchIds, [91, 92]);
});

test('a listmonk row missing any field a decision rests on stops the send', () => {
  const entry = { id: 3, name: LIST3.name, subscription_status: 'confirmed' };
  const good = {
    lists: LIST3,
    subscribers: sub(1),
    campaigns: campaign(1, '2027-01-05', { started_at: null }),
    bounces: { id: 1, type: 'hard', created_at: NOW, campaign: null, email: 'a@b.test' },
  };
  const without = (row, key) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== key));
  const unreadable = (key, row) => decideSend(input({ [key]: rows([row]) })).reason === 'source-unreadable';
  const required = {
    lists: ['id', 'name'],
    subscribers: ['id', 'email', 'status', 'lists'],
    campaigns: ['id', 'name', 'status', 'sent', 'to_send', 'bounces', 'lists', 'started_at'],
    bounces: ['id', 'type', 'created_at', 'campaign', 'email'],
  };
  for (const [key, fields] of Object.entries(required)) {
    assert.equal(unreadable(key, good[key]), false, `${key}: the good row`);
    assert.ok(unreadable(key, null), `${key}: null row`);
    for (const field of fields) assert.ok(unreadable(key, without(good[key], field)), `${key} without ${field}`);
  }
  for (const field of Object.keys(entry)) {
    assert.ok(unreadable('subscribers', sub(1, { lists: [without(entry, field)] })), `list entry without ${field}`);
    assert.ok(unreadable('subscribers', sub(1, { lists: [{ ...entry, [field]: null }] })), `list entry with null ${field}`);
  }
  assert.ok(unreadable('campaigns', campaign(1, '2027-01-05', { started_at: 'soon' })));
  assert.ok(unreadable('bounces', { ...good.bounces, created_at: 'yesterday' }));
  assert.ok(unreadable('bounces', { ...good.bounces, campaign: {} }));
});

test('guardrail limits, late events, repeats and expiry', () => {
  const history = [{ id: 1, day: '2027-01-07', sent: 1000 }];
  const bounce = (n, type = 'hard', at = '2027-01-07T20:00:00Z') => Array.from({ length: n }, (_, i) => ({ type, campaign: { id: 1 }, subscriber_uuid: `u${i}`, created_at: at }));
  assert.equal(guardrail(history, bounce(19), '2027-01-07').paused, false);
  assert.equal(guardrail(history, bounce(20), '2027-01-07').paused, true);
  assert.equal(guardrail(history, bounce(1, 'complaint'), '2027-01-07').paused, true);
  assert.equal(guardrail([{ ...history[0], sent: 1001 }], bounce(1, 'complaint'), '2027-01-07').paused, false);
  // The same subscriber bouncing twice is one bounce.
  assert.equal(guardrail(history, [...bounce(19), ...bounce(19)], '2027-01-07').paused, false);
  // Heard about on the 19th, so the 19th and 20th are skipped, then a week one phase lower.
  const late = bounce(20, 'hard', '2027-01-19T20:00:00Z');
  assert.equal(guardrail(history, late, '2027-01-20').paused, true);
  assert.deepEqual([guardrail(history, late, '2027-01-21').paused, guardrail(history, late, '2027-01-21').dropPhases], [false, 1]);
  assert.equal(guardrail(history, late, '2027-01-27').dropPhases, 1);
  assert.equal(guardrail(history, late, '2027-01-28').dropPhases, 0);
});

test('without a master campaign, or without its footer, nothing sends', () => {
  assert.equal(decideSend(input({ inject: {} })).reason, 'no-master-campaign');
  assert.equal(decideSend(input({ inject: { master: { ...master, body: 'no footer' } } })).reason, 'master-missing-footer');
});

test('a slot sends once, and never outside Tue-Thu 08-11 Pacific', () => {
  assert.equal(decideSend(input({ campaigns: rows([...seeds, campaign(4, '2027-01-12', { status: 'running', sent: 0, to_send: 8 })]) })).reason, 'slot-already-sent');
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

const pulseInput = () => ({
  now: NOW,
  campaigns: rows([
    campaign(1, '2027-01-12', { sent: 8, started_at: '2027-01-12T10:00:00Z' }),
    { id: 2, name: 'test', status: 'finished', sent: 1, to_send: 1, bounces: 0, lists: [{ id: 5 }], started_at: '2027-01-12T10:00:00Z' },
  ]),
  bounces: rows([]),
  subscribers: rows([sub(1)]),
  replyNotes: { data: { notes: { totalCount: 0 } } },
  captureNotes: { data: { notes: { totalCount: 0 } } },
});
const ourAccount = { account: { primary_email_address: 'konative@tolowa.net' } };
const signups = (times, has_next_page = false) => ({ subscribers: times.map((created_at) => ({ created_at })), pagination: { has_next_page } });
const quiet = () => ({ ...pulseInput(), campaigns: rows([]) });

test('pulse counts non-test sends, replies and bounces', () => {
  const unconnected = buildPulse({ ...pulseInput(), kitConnected: false });
  assert.equal(unconnected.sent24h, 8);
  assert.equal(unconnected.kitSignups24h, null);
  assert.match(unconnected.message, /reply capture not connected/);
  const busy = buildPulse({
    ...pulseInput(), kitConnected: false,
    replyNotes: { data: { notes: { totalCount: 2 } } }, captureNotes: { data: { notes: { totalCount: 5 } } },
    bounces: rows([['hard', NOW], ['complaint', NOW], ['hard', '2027-01-01T00:00:00Z']].map(([type, created_at], i) => ({ id: i + 1, type, created_at, campaign: null, email: 'a@b.test' }))),
  });
  assert.deepEqual([busy.responded24h, busy.bounced24h, busy.complaints24h, busy.replyCaptureConnected], [2, 1, 1, true]);
});

test('the pulse stays quiet on old history and speaks up for recent events', () => {
  const old = { ...pulseInput(), kitConnected: false, campaigns: rows(seeds.map((c) => ({ ...c, started_at: `${c.name.slice(-18, -8)}T16:00:00Z` }))) };
  const still = buildPulse(old);
  assert.deepEqual([still.cadenceSentTotal, still.sent24h, still.notify], [12, 0, false]);
  const complained = buildPulse({ ...old, campaigns: rows([]), bounces: rows([{ id: 1, type: 'complaint', created_at: NOW, campaign: null, email: 'a@b.test' }]) });
  assert.deepEqual([complained.complaints24h, complained.notify], [1, true]);
  // The same bounce row twice is one complaint in the report.
  const row = { id: 1, type: 'complaint', created_at: NOW, campaign: null, email: 'a@b.test' };
  assert.equal(buildPulse({ ...old, campaigns: rows([]), bounces: rows([row, row]) }).complaints24h, 1);
  // A seed send goes to the TEST list, so it is not in sent24h, but it is still cadence activity.
  const seed = buildPulse({ ...old, campaigns: rows([campaign(1, '2027-01-12', { sent: 4, lists: [{ id: 5 }], started_at: '2027-01-12T10:00:00Z' })]) });
  assert.deepEqual([seed.sent24h, seed.notify], [0, true]);
  const unread = buildPulse({ ...old, replyNotes: { errors: [{ message: 'no' }] } });
  assert.deepEqual([unread.responded24h, unread.notify, unread.priority], [null, true, 4]);
});

test('the pulse reports the next send day, its phase and who is still untouched', () => {
  const name = 'KON-CADENCE T1 2027-01-11 s0';
  const mailedSub = sub(2, { lists: [{ id: 3, name: LIST3.name, subscription_status: 'confirmed' }, { id: 20, name, subscription_status: 'confirmed' }] });
  const base = { ...pulseInput(), kitConnected: false, subscribers: rows([sub(1), mailedSub]) };
  const history = [...seeds, campaign(8, '2027-01-11', { name })];
  const normal = buildPulse({ ...base, campaigns: rows(history) });
  assert.deepEqual(normal.upcoming, { nextSendDay: '2027-01-12', phase: 1, dayCap: 30, untouched: 1, paused: false });
  // Friday looks ahead to Tuesday.
  assert.equal(buildPulse({ ...base, campaigns: rows(history), now: '2027-01-15T15:00:00Z' }).upcoming.nextSendDay, '2027-01-19');

  const bounce = (at) => rows([{ id: 1, type: 'complaint', campaign: { id: 8 }, subscriber_uuid: 'u', created_at: at }]);
  const paused = buildPulse({ ...base, campaigns: rows(history), bounces: bounce('2027-01-11T20:00:00Z') });
  assert.deepEqual([paused.upcoming.paused, paused.upcoming.phase, paused.notify], [true, 0, true]);
  const reduced = buildPulse({ ...base, campaigns: rows(history), bounces: bounce('2027-01-11T20:00:00Z'), now: '2027-01-14T15:00:00Z' });
  assert.deepEqual([reduced.upcoming.paused, reduced.upcoming.phase], [false, 0]);
});

test('Kit signups are counted inside exactly 24 hours, for the Konative account only', () => {
  const kit = (kitAccount, kitSignups) => buildPulse({ ...quiet(), kitConnected: true, kitAccount, kitSignups });
  const ours = kit(ourAccount, signups(['2027-01-12T15:00:00Z', '2027-01-11T16:00:00Z', '2027-01-11T15:59:00Z']));
  assert.deepEqual([ours.kitSignups24h, ours.notify, ours.priority], [2, true, 2]);
  assert.equal(kit(ourAccount, signups([])).notify, false);
  // A failed, refused or truncated read is reported even when there is nothing else to say.
  for (const failed of [
    kit({ error: 'x' }, null),
    kit({ account: { primary_email_address: 'other@tolowa.net' } }, null),
    kit(ourAccount, { error: 'x' }),
    kit(ourAccount, signups(['2027-01-12T15:00:00Z'], true)),
    kit(ourAccount, { subscribers: [{}], pagination: { has_next_page: false } }),
    kit(ourAccount, signups(['2027-01-12T15:00:00Z', 'not a date'])),
    kit(ourAccount, signups(['2027-01-12T15:00:00Z', undefined], true)),
  ]) {
    assert.deepEqual([failed.kitSignups24h, failed.notify, failed.priority], [null, true, 4], failed.kitStatus);
  }
});

const KIT_CRED = { ...DEFAULT_CREDENTIALS, kit: { id: 'k', name: 'Konative Kit API key' } };
const into = (workflow, target) => Object.entries(workflow.connections)
  .flatMap(([from, c]) => c.main.flatMap((links, output) => links.filter((l) => l.node === target).map(() => `${from}:${output}`)));

test('no Kit subscriber is read before the account check passes', () => {
  const pulse = buildPulseWorkflow({ credentials: KIT_CRED });
  assert.deepEqual(into(pulse, 'Kit signups'), ['Konative Kit account?:0']);
  assert.deepEqual(into(pulse, 'Konative Kit account?'), ['Kit account:0']);
  assert.match(pulse.nodes.find((n) => n.name === 'Kit signups').parameters.url, /created_after=\{\{.*slice\(0, 10\)/);
  const expression = pulse.nodes.find((n) => n.name === 'Konative Kit account?').parameters.conditions.conditions[0].leftValue;
  const passes = (json) => new Function('$json', `return ${expression.slice(3, -3)};`)(json);
  assert.equal(passes(ourAccount), true);
  for (const other of [{ account: { primary_email_address: 'other@tolowa.net' } }, { account: {} }, { error: 'x' }, {}]) {
    assert.equal(passes(other), false, JSON.stringify(other));
  }
});

test('the built batch check needs the same people and a complete read-back', () => {
  const live = buildSendWorkflow();
  const expression = live.nodes.find((n) => n.name === 'Batch matches?').parameters.conditions.conditions[0].leftValue;
  const check = (readBack, batchIds, total = readBack.length) => new Function('$', `return ${expression.slice(3, -3)};`)(
    (name) => ({ first: () => ({ json: name === 'Decide' ? { batchIds } : { data: { total, results: readBack.map((id) => ({ id })) } } }) }),
  );
  assert.equal(check([2, 1], [1, 2]), true);
  assert.equal(check([1, 3], [1, 2]), false);
  assert.equal(check([1], [1, 2]), false);
  // The page shows the selected people, but the list holds one more.
  assert.equal(check([1, 2], [1, 2], 3), false);
  assert.equal(check([1, 2], [1, 2], null), false);
  // A campaign can only be reached through that check.
  assert.deepEqual(into(live, 'Create campaign'), ['Batch matches?:0']);
});

test('opt-outs are unsubscribed on List 3 before any batch is made', () => {
  const live = buildSendWorkflow();
  const copy = live.nodes.find((n) => n.name === 'Copy opt-outs to List 3').parameters;
  assert.equal(copy.method, 'PUT');
  assert.match(copy.jsonBody, /optOutIds, action: 'unsubscribe', target_list_ids: \[3\]/);
  assert.deepEqual(into(live, 'Send this slot?').sort(), ['Copy opt-outs to List 3:0', 'Opt-outs to copy?:1']);
  assert.deepEqual(into(live, 'Create batch list'), ['Send this slot?:0']);
});

test('test copies need a secret header and cannot start a campaign or take recipients', () => {
  const live = JSON.parse(readFileSync(resolve(OUTPUT_DIR, 'konative-daily-send.workflow.json'), 'utf8'));
  assert.equal(live.active, false);
  assert.ok(live.nodes.some((n) => n.name === 'Start campaign'));
  assert.throws(() => buildSendWorkflow({ mode: 'decide', webhookPath: 'x' }), /credential/);
  assert.throws(() => buildPulseWorkflow({ mode: 'test', webhookPath: 'x' }), /credential/);

  const webhookAuth = { id: 'w', name: 'w' };
  const allowed = {
    decide: ['https://ntfy.sh/', TWENTY],
    prepare: ['https://ntfy.sh/', `${LISTMONK}/api/lists`, `${LISTMONK}/api/subscribers/lists`, `${LISTMONK}/api/campaigns`],
  };
  for (const [mode, urls] of Object.entries(allowed)) {
    const copy = buildSendWorkflow({ mode, webhookPath: 'x', webhookAuth });
    assert.equal(copy.nodes[0].parameters.authentication, 'headerAuth');
    for (const n of copy.nodes.filter((x) => x.type.endsWith('.httpRequest') && (x.parameters.method ?? 'GET') !== 'GET')) {
      assert.ok(urls.includes(n.parameters.url), `${mode}: ${n.name} writes to ${n.parameters.url}`);
    }
    for (const n of copy.nodes.filter((x) => x.type.endsWith('.code'))) assert.ok(!n.parameters.jsCode.includes('httpRequest'), n.name);
  }
  const prepare = buildSendWorkflow({ mode: 'prepare', webhookPath: 'x', webhookAuth });
  assert.ok(!JSON.stringify(prepare.nodes.slice(1)).includes("$('Test webhook')"), 'prepare reads nothing from the caller');
  assert.ok(prepare.nodes.some((n) => String(n.parameters.url).endsWith('list_id=5')));
});

test('a prepare copy drafts to TEST list members and nobody else', () => {
  const copy = buildSendWorkflow({ mode: 'prepare', webhookPath: 'x', webhookAuth: { id: 'w', name: 'w' }, testName: 'TEMP run 1' });
  const node = (name) => copy.nodes.find((n) => n.name === name);
  const people = [
    sub(1),
    sub(2),
    sub(91, { lists: [{ id: 5, name: 'TEST', subscription_status: 'confirmed' }] }),
    sub(92, { lists: [{ id: 5, name: 'TEST', subscription_status: 'confirmed' }] }),
  ];
  const run = (json) => (name) => ({ first: () => ({ json: json[name] }) });
  // Even if listmonk ignored the list filter and returned everyone, only list 5 members are picked.
  const [{ json: decision }] = new Function('$', node('Decide').parameters.jsCode)(run({ 'TEST list members': { data: { results: people } } }));
  assert.deepEqual(decision.batchIds, [91, 92]);
  const body = (name) => JSON.parse(new Function('$', `return ${node(name).parameters.jsonBody.slice(3, -3)};`)(
    run({ Decide: decision, 'Create batch list': { data: { id: 77 } } }),
  ));
  assert.deepEqual(body('Add batch members'), { ids: [91, 92], action: 'add', target_list_ids: [77], status: 'confirmed' });
  assert.deepEqual(body('Create campaign').lists, [77]);
  assert.equal(body('Create batch list').name, 'TEMP run 1');
});

test('the alert topic is never committed', () => {
  for (const build of Object.values(FILES)) {
    const text = render(build());
    assert.ok(text.includes(TOPIC_PLACEHOLDER));
    assert.ok(!/motion-fleet-[0-9a-f]{8}/.test(text));
  }
});

/** A stand-in n8n that records every write. */
function fakeN8n({ sendActive = false, connected = false } = {}) {
  const writes = [];
  const store = new Map([[ERROR_WORKFLOW_ID, { id: ERROR_WORKFLOW_ID, name: 'errors', nodes: [{ parameters: { url: 'https://ntfy.sh/topic-from-n8n' } }] }]]);
  if (connected) {
    const listmonk = { id: 'L1', name: DEFAULT_CREDENTIALS.listmonk.name };
    store.set('S', { id: 'S', name: SEND_NAME, active: sendActive, nodes: [{ credentials: { httpBasicAuth: listmonk }, parameters: {} }] });
    store.set('P', { id: 'P', name: PULSE_NAME, active: true, nodes: [] });
  }
  let next = 0;
  const fetchImpl = async (url, { method, body }) => {
    const path = url.split('/api/v1')[1];
    const data = body ? JSON.parse(body) : null;
    let out = null;
    if (method !== 'GET') writes.push({ method, path, data });
    if (method === 'GET' && path.startsWith('/workflows?')) out = { data: [...store.values()] };
    else if (method === 'GET') out = store.get(path.split('/')[2]);
    else if (path === '/credentials') out = { id: 'C1' };
    else if (path === '/workflows') { out = { ...data, id: `W${(next += 1)}`, active: false }; store.set(out.id, out); }
    else if (method === 'PUT') { out = { ...store.get(path.split('/')[2]), ...data }; store.set(out.id, out); }
    else if (path.endsWith('/activate')) { store.get(path.split('/')[2]).active = true; out = {}; }
    return { ok: true, status: 200, json: async () => out };
  };
  return { writes, store, fetchImpl };
}
const LISTMONK_ENV = { LISTMONK_API_USER: JSON.stringify({ username: randomUUID(), password: randomUUID() }) };

test('a first deploy creates both, activates only the pulse and fills in the topic', async () => {
  const n8n = fakeN8n();
  const result = await deploy({ activatePulse: true, env: LISTMONK_ENV, fetchImpl: n8n.fetchImpl });
  assert.deepEqual([result.send.active, result.pulse.active, result.kitConnected], [false, true, false]);
  const credential = n8n.writes.find((w) => w.path === '/credentials').data;
  assert.equal(credential.data.allowedDomains, 'lists.gokonative.com');
  assert.ok(JSON.stringify(n8n.store.get(result.send.id).nodes).includes('topic-from-n8n'));
});

test('a redeploy refreshes the credential, and an active sender is left untouched', async () => {
  const n8n = fakeN8n({ connected: true });
  await deploy({ env: { ...LISTMONK_ENV, KONATIVE_KIT_API_KEY: randomUUID() }, fetchImpl: n8n.fetchImpl });
  assert.ok(n8n.writes.some((w) => w.method === 'PATCH' && w.path === '/credentials/L1'));
  assert.equal(n8n.writes.find((w) => w.path === '/credentials').data.data.allowedDomains, 'api.kit.com');

  const active = fakeN8n({ connected: true, sendActive: true });
  await assert.rejects(deploy({ env: LISTMONK_ENV, fetchImpl: active.fetchImpl }), /active/);
  assert.deepEqual(active.writes, []);
  const pulseOnly = await deploy({ pulseOnly: true, env: {}, fetchImpl: active.fetchImpl });
  assert.equal(pulseOnly.send.active, true);
  assert.ok(!active.writes.some((w) => w.path === '/workflows/S'));
});

test('a redeploy never touches another workflow\'s credential of the same name', async () => {
  const name = DEFAULT_CREDENTIALS.listmonk.name;
  const uses = (id) => [{ credentials: { httpBasicAuth: { id, name } }, parameters: {} }];
  const n8n = fakeN8n({ connected: true });
  const theirs = { id: 'X', name: 'someone else', nodes: uses('THEIRS') };
  const others = [...n8n.store.values()];
  n8n.store.clear();
  for (const w of [theirs, ...others]) n8n.store.set(w.id, w);
  await deploy({ env: LISTMONK_ENV, fetchImpl: n8n.fetchImpl });
  assert.deepEqual(n8n.writes.filter((w) => w.method === 'PATCH').map((w) => w.path), ['/credentials/L1']);
  assert.ok(!JSON.stringify(n8n.writes).includes('THEIRS'));

  const split = fakeN8n({ connected: true });
  split.store.get('P').nodes = uses('L2');
  await assert.rejects(deploy({ env: LISTMONK_ENV, fetchImpl: split.fetchImpl }), /2 different credentials/);
  assert.deepEqual(split.writes, []);
});

test('a pulse-only deploy leaves an active sender and its listmonk login alone', async () => {
  const active = fakeN8n({ connected: true, sendActive: true });
  const result = await deploy({ pulseOnly: true, env: LISTMONK_ENV, fetchImpl: active.fetchImpl });
  assert.equal(result.listmonkRefreshed, false);
  assert.deepEqual(active.writes.map((w) => `${w.method} ${w.path}`), ['PUT /workflows/P']);
});

/** n8n, its test webhooks, listmonk, Twenty and Kit, as the verify script sees them. `fault` breaks one thing. */
function fakeLive(fault = {}) {
  const answer = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const uses = (nodeName, type) => ({ name: nodeName, credentials: { [type]: { id: nodeName, name: nodeName } }, parameters: {} });
  const workflows = new Map([
    [ERROR_WORKFLOW_ID, { id: ERROR_WORKFLOW_ID, name: 'errors', nodes: [{ parameters: { url: 'https://ntfy.sh/topic-from-n8n' } }] }],
    ['S', { id: 'S', name: SEND_NAME, active: Boolean(fault.senderActive), nodes: [uses('Lists', 'httpBasicAuth'), uses('Twenty opt-outs', 'httpHeaderAuth')] }],
    ['P', { id: 'P', name: PULSE_NAME, active: true, nodes: fault.kit ? [uses('Kit account', 'httpHeaderAuth')] : [] }],
  ]);
  // The first campaign and list are another run's: cleanup must not delete them.
  const listmonk = {
    campaigns: [
      { id: 1, name: TEST_DRAFT_NAME, status: 'draft', sent: 0, lists: [{ id: 5 }] },
      { id: 2, name: 'Earlier send', status: 'finished', sent: 2, lists: [{ id: 3 }], started_at: '2026-01-01T00:00:00Z' },
    ],
    lists: [{ id: 1, name: TEST_DRAFT_NAME }],
    bounces: fault.bounce ? [{ id: 1, type: 'hard', created_at: new Date().toISOString() }] : [],
  };
  let next = 100;
  const webhook = (path, init) => {
    const w = [...workflows.values()].find((x) => x.nodes[0]?.parameters.path === path);
    if (!init.headers?.['X-Test-Token']) return answer({}, fault.anonymous ?? 403);
    if (fault.status) return answer({}, fault.status);
    const body = JSON.parse(init.body);
    if (w.name.includes('(decide)')) {
      if (!body.inject.bounces || fault.breachIgnored) return answer({ action: 'send', reason: 'due', batchSize: 8, exceptionSent: [] });
      return answer({ action: 'skip', reason: 'guardrail-breach', batchSize: fault.breachBatch ?? 0, exceptionSent: fault.noException ? [] : ['n1'] });
    }
    if (w.name.includes('(prepare)')) {
      const name = /const name = "([^"]+)"/.exec(w.nodes.find((n) => n.name === 'Decide').parameters.jsCode)[1];
      next += 1;
      listmonk.lists.push({ id: next, name });
      listmonk.campaigns.push({ id: next, name, status: 'draft', sent: fault.sent ?? 0, lists: [{ id: next }] });
      return answer({ status: 'draft', members: 4 });
    }
    return answer({
      since: new Date(Date.now() - 86400000).toISOString(),
      sent24h: 0, sentTotal: 2, cadenceSentTotal: 0, bounced24h: 0, complaints24h: 0, responded24h: 0,
      kitSignups24h: fault.kit ? 1 : null,
      kitStatus: fault.kit ? 'ok' : 'not connected: no Konative Kit API key',
      ...fault.pulse,
    });
  };
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    if (url === 'https://api.kit.com/v4/account') {
      return answer({ account: { primary_email_address: fault.kitAccount ?? 'konative@tolowa.net' } });
    }
    if (url === TWENTY && fault.twenty) return answer(fault.twenty);
    if (url.includes('/webhook/')) return webhook(url.split('/webhook/')[1], init);
    if (url === TWENTY) return answer({ data: { notes: { totalCount: 0 } } });
    if (url.startsWith('https://api.kit.com/')) {
      return answer({ subscribers: [{ created_at: new Date().toISOString() }], pagination: { has_next_page: false } });
    }
    if (url.startsWith(LISTMONK)) {
      const [, kind, id] = /\/api\/(campaigns|lists|bounces)(?:\/(\d+))?/.exec(url);
      if (method === 'DELETE') listmonk[kind] = listmonk[kind].filter((x) => x.id !== Number(id));
      if (kind === 'bounces') return answer(listmonkBounces(url, listmonk.bounces, '5.1.0'));
      return answer({ data: { results: listmonk[kind], total: listmonk[kind].length } });
    }
    const path = url.split('/api/v1')[1];
    if (path.startsWith('/workflows?')) return answer({ data: [...workflows.values()] });
    if (path === '/credentials') return answer({ id: 'T' });
    if (path === '/workflows') {
      next += 1;
      const made = { ...JSON.parse(init.body), id: `W${next}` };
      workflows.set(made.id, made);
      return answer(made);
    }
    if (method === 'DELETE' && path.startsWith('/workflows/')) workflows.delete(path.split('/')[2]);
    return answer({});
  };
  return { fetchImpl, workflows, listmonk };
}

test('verify passes a good build and fails each broken one, cleaning up only its own resources', async () => {
  const env = { ...LISTMONK_ENV, TWENTY_API_TOKEN: randomUUID(), KONATIVE_KIT_API_KEY: randomUUID() };
  const run = (live) => verify({ env, fetchImpl: live.fetchImpl, sleep: async () => {}, log: () => {} });
  const untouched = (live, label) => {
    assert.deepEqual([...live.workflows.keys()], [ERROR_WORKFLOW_ID, 'S', 'P'], label);
    assert.deepEqual(live.listmonk.lists.map((l) => l.id), [1], label);
    assert.deepEqual(live.listmonk.campaigns.map((c) => c.id).filter((id) => id <= 2), [1, 2], label);
  };
  for (const fault of [{}, { kit: true }, { bounce: true, pulse: { bounced24h: 1 } }]) {
    const good = fakeLive(fault);
    await run(good);
    untouched(good, JSON.stringify(fault));
    assert.equal(good.listmonk.campaigns.length, 2);
  }
  const faults = [
    { anonymous: 200 }, { status: 500 }, { senderActive: true }, { breachIgnored: true }, { breachBatch: 8 }, { noException: true }, { sent: 1 },
    { pulse: { sentTotal: 3 } }, { pulse: { sent24h: 1 } }, { pulse: { cadenceSentTotal: 1 } }, { pulse: { bounced24h: 1 } },
    { pulse: { complaints24h: 1 } }, { pulse: { responded24h: null } }, { pulse: { since: '2026-01-01T00:00:00Z' } },
    { pulse: { kitSignups24h: 0 } }, { kit: true, pulse: { kitStatus: 'unreadable: x', kitSignups24h: null } }, { kit: true, pulse: { kitSignups24h: 5 } },
    { kit: true, kitAccount: 'other@tolowa.net' }, { twenty: { errors: [{ message: 'no' }], data: { notes: { totalCount: 0 } } } },
    { twenty: { data: {} }, pulse: { responded24h: undefined } },
  ];
  for (const fault of faults) {
    const live = fakeLive(fault);
    await assert.rejects(run(live), /verify failed/, JSON.stringify(fault));
    untouched(live, JSON.stringify(fault));
  }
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
