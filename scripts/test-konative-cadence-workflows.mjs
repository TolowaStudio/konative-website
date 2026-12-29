import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  SEED_CAP, buildPulse, decideSend, guardrail, rampPhase, selectBatch, slotQuota, suppressionFromTwenty,
} from './n8n/konative-cadence-lib.mjs';
import {
  DEFAULT_CREDENTIALS, ERROR_WORKFLOW_ID, FILES, LISTMONK, OUTPUT_DIR, PULSE_NAME, SEND_NAME, TOPIC_PLACEHOLDER, TWENTY,
  buildPulseWorkflow, buildSendWorkflow, render,
} from './n8n/build-konative-cadence-workflows.mjs';
import { deploy } from './n8n/deploy-konative-cadence-workflows.mjs';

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
});

const targets = (edges, hasNextPage = false) => ({ noteTargets: { pageInfo: { hasNextPage }, edges: edges.map((node) => ({ node })) } });

test('a bulk suppression note suppresses its person, and a malformed one stops the send', () => {
  const noted = [page('notes', [targets([{ targetPerson: { id: 't1', emails: { primaryEmail: 'p1@example.test' } } }])])];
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
  const mailed = run([campaign(8, '2027-01-07', { name, status: 'running', sent: 0 })]);
  assert.deepEqual(mailed.batchIds, [2]);
  assert.deepEqual(mailed.alerts, []);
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

const pulseInput = () => ({
  now: NOW,
  campaigns: rows([
    campaign(1, '2027-01-12', { sent: 8, started_at: '2027-01-12T10:00:00Z' }),
    { id: 2, name: 'test', status: 'finished', sent: 1, lists: [{ id: 5 }], started_at: '2027-01-12T10:00:00Z' },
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
    bounces: rows([{ type: 'hard', created_at: NOW }, { type: 'complaint', created_at: NOW }, { type: 'hard', created_at: '2027-01-01T00:00:00Z' }]),
  });
  assert.deepEqual([busy.responded24h, busy.bounced24h, busy.complaints24h, busy.replyCaptureConnected], [2, 1, 1, true]);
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
});

test('the built batch check compares people, not a count', () => {
  const expression = buildSendWorkflow().nodes.find((n) => n.name === 'Batch matches?').parameters.conditions.conditions[0].leftValue;
  const check = (readBack, batchIds) => new Function('$', `return ${expression.slice(3, -3)};`)(
    (name) => ({ first: () => ({ json: name === 'Decide' ? { batchIds } : { data: { results: readBack.map((id) => ({ id })) } } }) }),
  );
  assert.equal(check([2, 1], [1, 2]), true);
  assert.equal(check([1, 3], [1, 2]), false);
  assert.equal(check([1], [1, 2]), false);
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
const LISTMONK_ENV = { LISTMONK_API_USER: JSON.stringify({ username: 'u', password: 'p' }) };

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
  await deploy({ env: { ...LISTMONK_ENV, KONATIVE_KIT_API_KEY: 'k' }, fetchImpl: n8n.fetchImpl });
  assert.ok(n8n.writes.some((w) => w.method === 'PATCH' && w.path === '/credentials/L1'));
  assert.equal(n8n.writes.find((w) => w.path === '/credentials').data.data.allowedDomains, 'api.kit.com');

  const active = fakeN8n({ connected: true, sendActive: true });
  await assert.rejects(deploy({ env: LISTMONK_ENV, fetchImpl: active.fetchImpl }), /active/);
  assert.deepEqual(active.writes, []);
  const pulseOnly = await deploy({ pulseOnly: true, env: {}, fetchImpl: active.fetchImpl });
  assert.equal(pulseOnly.send.active, true);
  assert.ok(!active.writes.some((w) => w.path === '/workflows/S'));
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
