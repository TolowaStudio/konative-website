#!/usr/bin/env node
/**
 * KON-64: prove the workflows on the real n8n without sending anything.
 *
 *   motion-secret run motion-n8n-api-key N8N_API_KEY -- \
 *   motion-secret run LISTMONK-API-USER LISTMONK_API_USER -- \
 *     node scripts/n8n/verify-konative-cadence-on-n8n.mjs
 *
 * Runs after the deploy script, and exits non-zero when any check fails. Once KON-62 has activated
 * the sender, pass --sender-active. It creates throwaway copies behind a one-off secret header, runs
 * them, and deletes them with everything they made. No copy can start a campaign.
 *   decide  a normal slot, then the same slot with one injected bounce (raises a TEST alert)
 *   prepare builds a batch list and a DRAFT from the TEST list, then deletes both
 *   pulse   one run of the morning pulse
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import {
  LISTMONK, PULSE_NAME, SEND_NAME, TEST_DRAFT_NAME, buildPulseWorkflow, buildSendWorkflow,
} from './build-konative-cadence-workflows.mjs';
import { alertTopicFrom, api, listWorkflows } from './deploy-konative-cadence-workflows.mjs';

const WEBHOOK_BASE = 'https://n8n.tolowastudio.com/webhook';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const master = { subject: 'TEST master (not a send)', body: 'TEST {{ UnsubscribeURL }} East Wenatchee', from_email: 'Jake Rivers <jake@gokonative.com>', content_type: 'plain', template_id: 1 };
const seeds = ['2027-01-05', '2027-01-06', '2027-01-07'].map((day, i) => ({ id: 9001 + i, name: `KON-CADENCE T1 ${day} s0 SEED`, status: 'finished', sent: 4, to_send: 4, tags: [], lists: [{ id: 5 }] }));
const slot = { now: '2027-01-12T16:00:00Z', campaigns: seeds, master };
const breach = [{ type: 'hard', campaign: { id: 9003 }, subscriber_uuid: 'simulated', created_at: '2027-01-07T20:00:00Z' }];

function check(ok, what) {
  if (!ok) throw new Error(`verify failed: ${what}`);
}

export async function verify({ env = process.env, fetchImpl = fetch, sleep = pause, log = console.log, senderActive = false } = {}) {
  const opts = { env, fetchImpl };
  const n8n = (method, path, body) => api(method, path, body, opts);

  /** Run one throwaway copy. Each case is [label, request body, check of the answer]. */
  async function run(workflow, path, header, cases) {
    const made = await n8n('POST', '/workflows', workflow);
    try {
      await n8n('POST', `/workflows/${made.id}/activate`);
      await sleep(3000);
      const url = `${WEBHOOK_BASE}/${path}`;
      const anonymous = await fetchImpl(url, { method: 'POST' });
      log(`without the secret header: HTTP ${anonymous.status}`);
      check([401, 403].includes(anonymous.status), `the test webhook answered ${anonymous.status} without its secret header`);
      for (const [label, body, expect] of cases) {
        const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...header }, body: JSON.stringify(body) });
        const text = await res.text();
        log(`--- ${label}: HTTP ${res.status}\n${text.slice(0, 2000)}`);
        check(res.ok, `${label} answered HTTP ${res.status}`);
        const answer = JSON.parse(text);
        expect(Array.isArray(answer) ? answer[0] : answer);
      }
    } finally {
      await n8n('POST', `/workflows/${made.id}/deactivate`).catch((error) => log(error.message));
      // n8n refuses a delete while it is still unpublishing.
      await sleep(10000);
      await n8n('DELETE', `/workflows/${made.id}`);
    }
  }

  async function listmonk(method, path) {
    const { username, password } = JSON.parse(env.LISTMONK_API_USER);
    const res = await fetchImpl(`${LISTMONK}/api${path}`, { method, headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } });
    if (!res.ok) throw new Error(`listmonk ${method} ${path} -> ${res.status}`);
    return (await res.json()).data;
  }

  const workflows = await listWorkflows(opts);
  const send = workflows.find((w) => w.name === SEND_NAME);
  const pulse = workflows.find((w) => w.name === PULSE_NAME);
  check(send && pulse, 'the send and pulse workflows are not both on n8n: deploy first');
  log(`send ${send.id} active=${send.active}; pulse ${pulse.id} active=${pulse.active}`);
  check(send.active === senderActive, `the send workflow is ${send.active ? 'active' : 'inactive'}`);
  const credentialOf = (w, node, type) => w.nodes.find((n) => n.name === node)?.credentials?.[type] ?? null;
  const credentials = {
    listmonk: credentialOf(send, 'Lists', 'httpBasicAuth'),
    twenty: credentialOf(send, 'Twenty opt-outs', 'httpHeaderAuth'),
    kit: credentialOf(pulse, 'Kit account', 'httpHeaderAuth'),
  };
  const alertTopic = alertTopicFrom(workflows, env);
  const token = randomBytes(24).toString('hex');
  const runId = randomUUID().slice(0, 8);
  const name = `TEMP KON-64 test webhook ${runId}`;
  // Only this run's list and draft carry this name, so cleanup cannot touch another run's.
  const testName = `${TEST_DRAFT_NAME} ${runId}`;
  const named = async (kind) => (await listmonk('GET', `/${kind}?per_page=all&no_body=true`)).results.filter((x) => x.name === testName);
  const made = await n8n('POST', '/credentials', { name, type: 'httpHeaderAuth', data: { name: 'X-Test-Token', value: token } });
  const webhookAuth = { id: made.id, name };
  const header = { 'X-Test-Token': token };
  const copy = (build, extra) => {
    const webhookPath = `kon64-test-${randomUUID()}`;
    return [build({ credentials, alertTopic, webhookAuth, webhookPath, ...extra }), webhookPath];
  };
  try {
    // Page size 10 makes the opt-out read take several pages.
    const [decide, decidePath] = copy(buildSendWorkflow, { mode: 'decide', pageSize: 10 });
    await run(decide, decidePath, header, [
      ['normal slot, Tue 2027-01-12 08:00', { inject: slot }, (d) => {
        check(d.action === 'send' && d.batchSize > 0, `a normal slot chose ${d.action} (${d.reason}) with ${d.batchSize} contacts`);
      }],
      ['same slot with one injected bounce', { inject: { ...slot, bounces: breach } }, (d) => {
        check(d.action === 'skip' && d.reason === 'guardrail-breach', `the breach was not skipped: ${d.action} (${d.reason})`);
        check(d.batchSize === 0, `the breached slot still has ${d.batchSize} contacts`);
        check(d.exceptionSent?.length > 0 && d.exceptionSent.every(Boolean), 'the breach raised no exception');
      }],
    ]);
    const [prepare, preparePath] = copy(buildSendWorkflow, { mode: 'prepare', testName });
    try {
      await run(prepare, preparePath, header, [['draft from the TEST list', {}, (d) => {
        check(d.status === 'draft' && d.members > 0, `the TEST campaign came back ${d.status} with ${d.members} members`);
      }]]);
      const drafts = await named('campaigns');
      for (const c of drafts) log(`draft ${c.id}: status=${c.status} sent=${c.sent}`);
      check(drafts.length === 1 && drafts[0].status === 'draft' && drafts[0].sent === 0, 'expected one unsent draft');
    } finally {
      for (const c of (await named('campaigns')).filter((x) => x.status === 'draft')) await listmonk('DELETE', `/campaigns/${c.id}`);
      for (const l of await named('lists')) await listmonk('DELETE', `/lists/${l.id}`);
    }
    const left = { campaigns: (await named('campaigns')).length, lists: (await named('lists')).length };
    log(`left behind: ${left.campaigns} campaigns, ${left.lists} lists`);
    check(left.campaigns === 0 && left.lists === 0, 'the test left something in listmonk');
    const [test, testPath] = copy(buildPulseWorkflow, { mode: 'test' });
    await run(test, testPath, header, [['pulse', {}, (p) => {
      check(typeof p.sent24h === 'number' && typeof p.sentTotal === 'number' && typeof p.kitStatus === 'string', 'the pulse returned no numbers');
    }]]);
  } finally {
    await n8n('DELETE', `/credentials/${webhookAuth.id}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verify({ senderActive: process.argv.includes('--sender-active') });
    console.log('verify passed');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
